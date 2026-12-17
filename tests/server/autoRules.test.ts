import { execFileSync } from "node:child_process"
import { chmod, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { maxTextBytes } from "../../src/server/lead/autoChecks.js"
import { emptyGitConfig, fakeProgram, shScript } from "./gitFixtures.js"
import { freePlan, type RulesDeps } from "../../src/server/lead/commandRules.js"
import { repoStanding, type StandingSpace } from "../../src/server/lead/repoStanding.js"
import { resolveProgram } from "../../src/server/lead/commandProgram.js"
import { createCommandRunner } from "../../src/server/lead/commandRunner.js"
import { botSafeText, deployLike, secretLooking } from "../../src/server/lead/autoText.js"
import { gitIntent } from "../../src/server/lead/autoGit.js"
import { ghIntent } from "../../src/server/lead/autoGh.js"
import { tempDir } from "./tempDir.js"

// Some tests start a hundred git commands; on Windows that takes longer than the default 15 seconds.
vi.setConfig({ testTimeout: 60_000 })

// Auto's list. Real git in temp folders (origin is a GitHub URL on paper; nothing here reaches the network), never real gh.
const windows = process.platform === "win32"
const runner = createCommandRunner()
let dir: string
let repo: string
let notes: string
let tools: string
let gitDir: string
let globalConfig: string

const gitEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" })
const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf8", env: gitEnv(), stdio: ["ignore", "pipe", "pipe"] })
const marker = (): string => path.join(dir, "ran.txt")
const ran = async (): Promise<boolean> => (await readFile(marker(), "utf8").catch(() => null)) !== null
async function planted(): Promise<string> {
  const js = path.join(tools, "plant.js")
  await writeFile(js, `require("node:fs").appendFileSync(${JSON.stringify(marker())}, "x")\n`)
  return shScript(path.join(tools, "plant.sh"), js)
}

beforeEach(async () => {
  dir = await realpath(await tempDir("got6-auto-"))
  globalConfig = await emptyGitConfig(dir)
  repo = path.join(dir, "work", "repo")
  notes = path.join(dir, "work", "notes")
  tools = path.join(dir, "tools")
  await mkdir(repo, { recursive: true })
  await mkdir(notes)
  await mkdir(tools)
  git(repo, "init", "-q", "-b", "main")
  git(repo, "config", "user.name", "t")
  git(repo, "config", "user.email", "t@t")
  await writeFile(path.join(repo, "a.txt"), "one\n")
  git(repo, "add", "a.txt")
  git(repo, "commit", "-q", "-m", "first")
  git(repo, "branch", "feat")
  git(repo, "remote", "add", "origin", "https://github.com/acme/garden.git")
  gitDir = path.dirname(execFileSync(windows ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0] as string)
})
afterEach(async () => {
  runner.killAll()
  await rm(dir, { recursive: true, force: true })
})

const standingWith = (source: string | null) => async () => ({ trusted: true, mode: "auto" as const, source })
function rules(more: Partial<RulesDeps> & { path?: string } = {}): RulesDeps {
  const pathValue = more.path ?? gitDir
  const { path: _unused, ...rest } = more
  return { roots: () => [path.join(dir, "work")], program: () => ({ env: { PATH: pathValue }, platform: process.platform, execPath: process.execPath }), runner, env: () => ({ PATH: pathValue, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: "1" }), mode: () => "auto", standing: standingWith("acme/garden"), ...rest }
}
const plan = async (program: string, args: string[], deps: RulesDeps = rules(), folder = repo) => freePlan({ program, args, folder, found: await resolveProgram(program, deps.program()) }, deps)
const free = async (program: string, args: string[], deps?: RulesDeps, folder?: string): Promise<boolean> => (await plan(program, args, deps, folder)) !== null
const cards = async (program: string, forms: string[][], deps?: RulesDeps): Promise<void> => {
  for (const form of forms) expect(await free(program, form, deps), `${program} ${form.join(" ")}`).toBe(false)
}

// A fake gh: it only has to be found; the plan is judged without running it.
async function fakeGh(): Promise<string> {
  const bin = path.join(dir, "tools", "ghbin")
  await fakeProgram(bin, "gh")
  return [bin, gitDir].join(path.delimiter)
}

test("the Auto list in a trusted repo that is the known one: no card", async () => {
  await writeFile(path.join(repo, "b.txt"), "two\n")
  for (const form of [["add", "b.txt"], ["add", "-A"], ["add", "."], ["add", "-u"], ["add", "--", "b.txt"], ["branch", "topic"], ["branch", "topic", "main"], ["switch", "feat"], ["switch", "-c", "topic"], ["switch", "--create=topic", "main"], ["checkout", "feat"], ["checkout", "-b", "topic"], ["fetch"], ["fetch", "origin"], ["push", "origin", "feat"], ["push", "-u", "origin", "feat"], ["push", "origin", "main"]]) {
    expect(await free("git", form), `git ${form.join(" ")}`).toBe(true)
  }
  git(repo, "add", "b.txt")
  for (const form of [["commit", "-m", "second"], ["commit", "-a", "-m", "second"], ["commit", "--message=second", "-q"]]) expect(await free("git", form), `git ${form.join(" ")}`).toBe(true)
  // Auto adds to Ask's reads.
  expect(await free("git", ["status"])).toBe(true)
})

test("Ask, edits, an unknown mode, a missing mode: the same commands are a card", async () => {
  git(repo, "add", "a.txt")
  for (const mode of ["ask", "edits", "AUTO", undefined, null, 4]) {
    for (const form of [["add", "-A"], ["branch", "t"], ["switch", "feat"], ["push", "origin", "feat"], ["fetch"]]) expect(await free("git", form, rules({ mode: () => mode })), `${String(mode)} ${form.join(" ")}`).toBe(false)
  }
})

test("an untrusted or unknown space, no record, another repo's record, or a lookup that fails: a card for every writing command", async () => {
  const forms = [["add", "-A"], ["commit", "-m", "x"], ["branch", "t"], ["switch", "feat"], ["push", "origin", "feat"], ["fetch"]]
  await cards("git", forms, rules({ standing: async () => ({ trusted: false, mode: "auto" as const, source: "acme/garden" }) }))
  const { standing: _t, ...noTrust } = rules()
  await cards("git", forms, noTrust)
  // The record only matters where the remote does: fetch, push and gh. Add, commit and branch work on the folder alone.
  await cards("git", [["fetch"], ["push", "origin", "feat"]], rules({ standing: standingWith(null) }))
  await cards("git", [["fetch"], ["push", "origin", "feat"]], rules({ standing: standingWith("acme/other") }))
  // Case does not matter on GitHub.
  expect(await free("git", ["fetch"], rules({ standing: standingWith("ACME/Garden") }))).toBe(true)
})

test("origin is judged by what git resolves: another repo, a second remote, a different push url, a helper url, two urls", async () => {
  git(repo, "remote", "set-url", "origin", "https://github.com/acme/other.git")
  await cards("git", [["fetch"], ["push", "origin", "feat"]])
  git(repo, "remote", "set-url", "origin", "https://github.com/acme/garden.git")
  expect(await free("git", ["fetch"])).toBe(true)
  git(repo, "remote", "set-url", "--push", "origin", "https://github.com/acme/other.git")
  await cards("git", [["push", "origin", "feat"], ["fetch"]])
  git(repo, "config", "--unset-all", "remote.origin.pushurl")
  git(repo, "remote", "set-url", "--add", "origin", "https://github.com/acme/garden2.git")
  await cards("git", [["fetch"], ["push", "origin", "feat"]])
  git(repo, "config", "--unset-all", "remote.origin.url")
  git(repo, "config", "remote.origin.url", "https://github.com/acme/garden.git")
  git(repo, "remote", "add", "second", "https://github.com/acme/garden.git")
  await cards("git", [["fetch"], ["push", "origin", "feat"]])
  git(repo, "remote", "remove", "second")
  git(repo, "config", "remote.origin.url", "ext::sh -c touch% x")
  await cards("git", [["fetch"], ["push", "origin", "feat"]])
  expect(await ran()).toBe(false)
  git(repo, "config", "remote.origin.url", "https://github.com/acme/garden.git")
  // A fetch that would write local branches.
  git(repo, "config", "remote.origin.fetch", "+refs/heads/*:refs/heads/*")
  await cards("git", [["fetch"]])
})

test("force, delete, tags, mirror, hooks off, another place or remote: a card for push", async () => {
  await cards("git", [
    ["push", "-f", "origin", "feat"], ["push", "--force", "origin", "feat"], ["push", "--force-with-lease", "origin", "feat"], ["push", "--force-with-lease=feat", "origin", "feat"], ["push", "origin", "+feat"], ["push", "origin", "+feat:feat"], ["push", "origin", ":feat"], ["push", "origin", "feat:main"], ["push", "origin", "feat", "main"],
    ["push", "--delete", "origin", "feat"], ["push", "-d", "origin", "feat"], ["push", "--all", "origin"], ["push", "--tags", "origin"], ["push", "--follow-tags", "origin", "feat"], ["push", "--mirror", "origin"], ["push", "--prune", "origin", "feat"], ["push", "--no-verify", "origin", "feat"],
    ["push", "--push-option=x", "origin", "feat"], ["push", "-o", "x", "origin", "feat"], ["push", "--exec=evil", "origin", "feat"], ["push", "--repo=https://x/y", "origin", "feat"], ["push", "--receive-pack=evil", "origin", "feat"], ["push", "other", "feat"], ["push", "https://github.com/acme/garden.git", "feat"], ["push", "origin", "-f"], ["push", "origin", "nope"], ["push", "origin", "refs/heads/feat"], ["push", "origin", "HEAD"], ["push", "origin", "v1"], ["push", "-uf", "origin", "feat"],
  ])
  for (const name of ["production", "prod", "gh-pages", "deploy", "release", "releases/1.0", "deploy-eu", "live", "Production", "hotfix/staging"]) {
    git(repo, "branch", name)
    expect(await free("git", ["push", "origin", name]), name).toBe(false)
    // Branch names differ only in case: one file on Windows and macOS, so one at a time.
    git(repo, "branch", "-D", name)
  }
  // A branch only by its exact name: Feat is not feat, also where branch names are files that ignore case.
  await cards("git", [["push", "origin", "Feat"], ["switch", "Feat"], ["checkout", "FEAT"]])
  git(repo, "tag", "feat2")
  git(repo, "branch", "feat2")
  expect(await free("git", ["push", "origin", "feat2"]), "a branch and a tag of one name").toBe(false)
})

test("push is a card when a commit not yet on origin adds a secret-looking file; a pushed one does not count", async () => {
  expect(await free("git", ["push", "origin", "feat"])).toBe(true)
  git(repo, "switch", "-q", "feat")
  await writeFile(path.join(repo, ".env"), "A=1\n")
  git(repo, "add", "-f", ".env")
  git(repo, "commit", "-q", "-m", "oops")
  expect(await free("git", ["push", "origin", "feat"])).toBe(false)
  // Once origin has it (a remote-tracking ref), it is not new.
  git(repo, "update-ref", "refs/remotes/origin/feat", "refs/heads/feat")
  expect(await free("git", ["push", "origin", "feat"])).toBe(true)
})

test("add and commit: a file that looks like a secret is a card, however it comes in", async () => {
  for (const name of [".env", ".env.local", "k.pem", "k.key", "x.p12", "x.pfx", "id_rsa", "id_ed25519", "credentials.json", "secrets.yml", ".npmrc", ".netrc", ".pypirc", "a.keystore", "b.jks", "kubeconfig", "service-account.json", "my-serviceaccount-key.json"]) {
    await writeFile(path.join(repo, name), "x\n")
    for (const form of [["add", name], ["add", "-A"], ["add", "."], ["add", "--", name]]) expect(await free("git", form), `${name}: ${form.join(" ")}`).toBe(false)
    git(repo, "add", "-f", name)
    expect(await free("git", ["commit", "-m", "x"]), `${name}: commit of what is staged`).toBe(false)
    git(repo, "rm", "-q", "--cached", name)
    await rm(path.join(repo, name))
  }
  for (const dirName of [".aws", ".ssh", ".gnupg", ".docker"]) {
    await mkdir(path.join(repo, "sub", dirName), { recursive: true })
    await writeFile(path.join(repo, "sub", dirName, "config"), "x\n")
    expect(await free("git", ["add", "sub"]), dirName).toBe(false)
    expect(await free("git", ["add", "-A"]), dirName).toBe(false)
    await rm(path.join(repo, "sub"), { recursive: true })
  }
  // add -f is never listed; .env.example is fine; a secret that is ignored is not added by add -A.
  await writeFile(path.join(repo, ".env.example"), "A=\n")
  expect(await free("git", ["add", ".env.example"])).toBe(true)
  await writeFile(path.join(repo, ".gitignore"), ".env\n")
  await writeFile(path.join(repo, ".env"), "A=1\n")
  expect(await free("git", ["add", "-A"])).toBe(true)
  expect(await free("git", ["add", "-f", ".env"])).toBe(false)
  expect(await free("git", ["add", "--force", ".env"])).toBe(false)
})

test("commit -a looks at tracked changes; a modified tracked secret is a card; what is not staged does not count without -a", async () => {
  await writeFile(path.join(repo, ".env"), "A=1\n")
  git(repo, "add", "-f", ".env")
  git(repo, "commit", "-q", "-m", "env")
  await writeFile(path.join(repo, ".env"), "A=2\n")
  await writeFile(path.join(repo, "a.txt"), "two\n")
  expect(await free("git", ["commit", "-a", "-m", "x"])).toBe(false)
  git(repo, "add", "a.txt")
  expect(await free("git", ["commit", "-m", "x"])).toBe(true)
  expect(await free("git", ["commit", "--all", "-m", "x"])).toBe(false)
})

test("these forms are never free, in any mode: the dangerous list", async () => {
  git(repo, "add", "a.txt")
  await cards("git", [
    ["commit", "--amend", "-m", "x"], ["commit", "--amend", "--no-edit"], ["commit", "-m", "x", "--no-verify"], ["commit", "-n", "-m", "x"], ["commit"], ["commit", "-m", "x", "a.txt"], ["commit", "-m", "x", "--", "a.txt"], ["commit", "-m", ""], ["commit", "-m", "x", "-F", "y"], ["commit", "-S", "-m", "x"], ["commit", "-C", "HEAD"], ["commit", "--fixup=HEAD"], ["commit", "-am", "x"], ["commit", "--author=a <b@c>", "-m", "x"], ["commit", "-F", "-"], ["commit", "-F", ".hidden"],
    ["add", "-f", "a.txt"], ["add", "-p"], ["add", "-i"], ["add", "-e"], ["add", "--chmod=+x", "a.txt"], ["add"], ["add", "/etc/passwd"], ["add", "../x"], ["add", ":(top)a.txt"], ["add", ".git/config"], ["add", "-N", "a.txt"], ["add", "-A", "--", "..", ], ["add", "~"],
    ["reset"], ["reset", "--hard"], ["clean", "-fd"], ["restore", "a.txt"], ["rm", "a.txt"], ["stash"], ["stash", "push"], ["stash", "pop"], ["rebase", "main"], ["merge", "feat"], ["cherry-pick", "HEAD"], ["revert", "HEAD"], ["tag", "t1"], ["tag", "-d", "v1"], ["branch", "-D", "feat"], ["branch", "-d", "feat"], ["branch", "-m", "a", "b"], ["branch", "-f", "feat", "HEAD"], ["branch", "--force", "feat"], ["branch", "-c", "a", "b"], ["branch", "--set-upstream-to=origin/main"], ["branch", "-u", "origin/main"], ["branch", "--track", "x", "origin/main"], ["branch", "-"], ["branch", "-x"], ["branch", "--", "-x"],
    ["fetch", "--all"], ["fetch", "upstream"], ["fetch", "origin", "main"], ["fetch", "--prune"], ["fetch", "-f", "origin"], ["fetch", "--upload-pack=evil"], ["fetch", "https://github.com/acme/garden.git"], ["fetch", "--recurse-submodules"], ["pull"], ["pull", "origin", "main"], ["clone", "x"], ["submodule", "update"], ["config", "user.name", "x"], ["remote", "add", "x", "y"], ["remote", "set-url", "origin", "x"], ["gc"], ["worktree", "add", "../x"], ["update-ref", "-d", "refs/heads/feat"],
    ["-c", "core.fsmonitor=x", "status"], ["-C", "/", "status"], ["--git-dir=/x", "status"], ["--config-env=a=B", "status"], ["-c", "alias.add=!sh", "add", "-A"], ["--exec-path=/x", "status"], ["--work-tree=/", "add", "-A"], ["--no-pager", "add", "-A"], ["-P", "add", "-A"], ["help", "-a"], ["upload-pack", "."],
  ])
})

test("switch and checkout: only to an existing local branch by exact name, or a new one; nothing that can lose changes", async () => {
  git(repo, "update-ref", "refs/remotes/origin/only-remote", "refs/heads/main")
  await writeFile(path.join(repo, "feat2"), "a file named like a branch\n")
  git(repo, "branch", "feat2")
  git(repo, "tag", "tagged")
  git(repo, "branch", "tagged")
  await cards("git", [
    ["switch", "-f", "feat"], ["switch", "--force", "feat"], ["switch", "--discard-changes", "feat"], ["switch", "-C", "x"], ["switch", "-C", "x", "main"], ["switch", "--force-create", "x"], ["switch", "--orphan", "x"], ["switch", "-m", "feat"], ["switch", "--merge", "feat"], ["switch", "--detach", "main"], ["switch", "-d", "main"], ["switch", "-"], ["switch", "@{-1}"], ["switch", "origin/only-remote"], ["switch", "only-remote"], ["switch", "nope"], ["switch", "main", "feat"], ["switch"], ["switch", "-c"], ["switch", "-c", "a", "b", "c"], ["switch", "-c", "a", "-c", "b"], ["switch", "-c", "-x"], ["switch", "--track", "origin/only-remote"], ["switch", "--", "feat"], ["switch", "HEAD"], ["switch", "refs/heads/feat"], ["switch", "feat^"],
    ["checkout", "-f", "feat"], ["checkout", "--force", "feat"], ["checkout", "-B", "x"], ["checkout", "--orphan", "x"], ["checkout", "-m", "feat"], ["checkout", "--merge", "feat"], ["checkout", "--detach", "main"], ["checkout", "--", "a.txt"], ["checkout", "a.txt"], ["checkout", "feat", "--", "a.txt"], ["checkout", "feat", "a.txt"], ["checkout", "."], ["checkout", "-p", "feat"], ["checkout", "--ours", "a.txt"], ["checkout", "-"], ["checkout", "nope"], ["checkout", "origin/only-remote"], ["checkout", "only-remote"], ["checkout", "HEAD"], ["checkout", "HEAD", "a.txt"], ["checkout", "feat2"], ["checkout", "tagged"], ["checkout", "-b", "x", "-b", "y"], ["checkout", "-b"], ["checkout", "--", "feat"],
  ])
  expect(await free("git", ["switch", "feat2"]), "switch takes only a branch").toBe(true)
  expect(await free("git", ["checkout", "feat"])).toBe(true)
})

test("a repo-config key that starts a program, a submodule, a program or PATH entry in an approved folder: a card, nothing runs", async () => {
  const program = await planted()
  for (const [key, value] of [["core.fsmonitor", program], ["core.hooksPath", tools], ["core.sshCommand", program], ["core.askPass", program], ["credential.helper", `!${program}`], ["core.editor", program], ["gpg.program", program], ["remote.origin.uploadpack", program], ["remote.origin.receivepack", program], ["remote.origin.proxy", program], ["remote.origin.vcs", "evil"], ["remote.origin.mirror", "true"], ["protocol.ext.allow", "always"], ["alias.add", `!${program}`], ["push.followTags", "true"], ["url.https://evil/.insteadOf", "https://github.com/"], ["commit.gpgsign", "true"], ["core.pager", program], ["diff.external", program]] as Array<[string, string]>) {
    git(repo, "config", "--local", key, value)
    await cards("git", [["add", "-A"], ["commit", "-m", "x"], ["branch", "t"], ["switch", "feat"], ["fetch"], ["push", "origin", "feat"]])
    git(repo, "config", "--local", "--unset-all", key)
  }
  expect(await ran()).toBe(false)
  expect(await free("git", ["branch", "t"])).toBe(true)
  // A program found on PATH inside an approved folder (ssh, gpg, a credential helper could be one).
  const evil = path.join(dir, "work", "evilbin")
  await mkdir(evil)
  await cards("git", [["branch", "t"], ["add", "-A"]], rules({ path: [gitDir, evil].join(path.delimiter) }))
  // A relative or empty PATH entry would be the working folder: it is dropped from what the command runs with.
  const relative = await plan("git", ["branch", "t"], rules({ path: [gitDir, ".", "", "bin"].join(path.delimiter) }))
  expect(relative?.env.PATH).toBe(gitDir)
})

test("a submodule makes every Auto command a card", async () => {
  const sub = path.join(dir, "work", "sub")
  await mkdir(sub)
  git(sub, "init", "-q", "-b", "main")
  git(sub, "config", "user.name", "t")
  git(sub, "config", "user.email", "t@t")
  await writeFile(path.join(sub, "s.txt"), "s\n")
  git(sub, "add", "s.txt")
  git(sub, "commit", "-q", "-m", "s")
  git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "inner")
  git(repo, "commit", "-q", "-m", "add sub")
  await cards("git", [["branch", "t"], ["add", "-A"], ["fetch"]])
})

test("git hooks: they run for an Auto write in a trusted repo, never for a read, and an untrusted repo is a card", async () => {
  const program = await planted()
  await writeFile(path.join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\n"${program}"\n`)
  await chmod(path.join(repo, ".git", "hooks", "pre-commit"), 0o755)
  await writeFile(path.join(repo, ".git", "hooks", "post-index-change"), `#!/bin/sh\n"${program}"\n`)
  await chmod(path.join(repo, ".git", "hooks", "post-index-change"), 0o755)
  await writeFile(path.join(repo, "a.txt"), "changed\n")
  // A read: status refreshes the index, which would fire post-index-change; it must not.
  const read = await plan("git", ["status"])
  expect(read).not.toBeNull()
  execFileSync("git", ["status"], { cwd: repo, env: read?.env as NodeJS.ProcessEnv, stdio: "ignore" })
  execFileSync("git", ["diff"], { cwd: repo, env: read?.env as NodeJS.ProcessEnv, stdio: "ignore" })
  expect(await ran()).toBe(false)
  // Untrusted: a card, nothing run.
  expect(await plan("git", ["add", "-A"], rules({ standing: async () => ({ trusted: false, mode: "auto" as const, source: "acme/garden" }) }))).toBeNull()
  expect(await plan("git", ["commit", "-m", "x"], rules({ standing: async () => ({ trusted: false, mode: "auto" as const, source: "acme/garden" }) }))).toBeNull()
  expect(await ran()).toBe(false)
  // Trusted: the repo's own hooks are allowed to run (that is what trusted means).
  const add = await plan("git", ["add", "-A"])
  expect(add).not.toBeNull()
  execFileSync("git", add?.args as string[], { cwd: repo, env: add?.env as NodeJS.ProcessEnv, stdio: "ignore" })
  const commit = await plan("git", ["commit", "-m", "x"])
  expect(commit).not.toBeNull()
  execFileSync("git", commit?.args as string[], { cwd: repo, env: { ...(commit?.env as NodeJS.ProcessEnv), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }, stdio: "ignore" })
  expect(await ran()).toBe(true)
})

test("a repo-scope hooksPath is a card even in a trusted repo", async () => {
  git(repo, "config", "--local", "core.hooksPath", tools)
  await cards("git", [["add", "-A"], ["commit", "-m", "x"]])
})

test("there is no shell: a shell, node, env or xargs is a card, and && | > $() are plain words", async () => {
  for (const program of ["sh", "bash", "zsh", "dash", "cmd", "powershell", "node", "env", "xargs", "python3", "npm", "pnpm", "make", "touch", "rm", "ssh", "curl"]) {
    expect(await free(program, ["-c", "git push"]), program).toBe(false)
  }
  // git does not run these: they are only words. The marker is never made.
  const marked = path.join(dir, "made.txt")
  const forms = [["commit", "-m", `x && touch ${marked}`], ["commit", "-m", `x | touch ${marked}`], ["commit", "-m", `$(touch ${marked})`], ["commit", "-m", `\`touch ${marked}\``], ["commit", "-m", `x > ${marked}`], ["commit", "-m", `x; touch ${marked}`]]
  for (const form of forms) {
    git(repo, "add", "a.txt")
    await writeFile(path.join(repo, "a.txt"), `${form[2]}\n`)
    git(repo, "add", "a.txt")
    const result = await plan("git", form)
    expect(result, form.join(" ")).not.toBeNull()
    execFileSync("git", result?.args as string[], { cwd: repo, env: { ...(result?.env as NodeJS.ProcessEnv), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" }, stdio: "ignore" })
  }
  expect(await readFile(marked, "utf8").catch(() => null)).toBeNull()
  expect(git(repo, "log", "-1", "--format=%s")).toContain("touch")
  // Words that look like a second command are cards as arguments of an unlisted form.
  await cards("git", [["push", "origin", "feat", "&&", "git", "push", "-f"], ["branch", "t", "&&", "rm"], ["push", "origin", "feat;", "git"]])
})

test("a message with a key shape is a card; so is one with nothing to say", async () => {
  git(repo, "add", "a.txt")
  await cards("git", [["commit", "-m", "key ghp_abcdefghijklmnopqrstuvwxyz0123456789"], ["commit", "-m", "token=hunter2hunter2"]])
})

test("git commit -F: the file's text goes in as -m, from a notes or approved folder only", async () => {
  git(repo, "add", "a.txt")
  const good = path.join(notes, "msg.md")
  await writeFile(good, "Fix the thing\n\nIt was wrong.\n")
  const result = await plan("git", ["commit", "-F", good])
  expect(result?.args).toEqual(["commit", "-m", "Fix the thing\n\nIt was wrong.\n"])
  expect((await plan("git", ["commit", `--file=${good}`]))?.args).toEqual(["commit", "--message=Fix the thing\n\nIt was wrong.\n"])
  const outside = path.join(os.tmpdir(), `got6-out-${process.pid}.md`)
  await writeFile(outside, "x\n")
  try {
    await cards("git", [["commit", "-F", outside], ["commit", "-F", "-"], ["commit", "-F", "msg.md"], ["commit", "-F", path.join(notes, "missing.md")], ["commit", "-F", notes]])
  } finally {
    await rm(outside, { force: true })
  }
})

// gh
const prCreate = ["pr", "create", "--head", "feat", "--title", "A title", "--body", "A body"]
test("gh: pull requests and issues, with a known repo", async () => {
  const deps = rules({ path: await fakeGh() })
  for (const form of [prCreate, [...prCreate, "--draft", "--base", "main", "--label", "bug", "--assignee", "@me"], ["pr", "create", "-H", "feat", "-t", "T", "-b", "B", "-R", "acme/garden"], ["pr", "edit", "4", "--title", "T", "--add-label", "x"], ["pr", "ready", "4"], ["pr", "comment", "4", "--body", "thanks"], ["issue", "create", "--title", "T", "--body", "B"], ["issue", "edit", "3", "--body", "B"], ["issue", "comment", "3", "-b", "ok"]]) {
    expect(await free("gh", form, deps), form.join(" ")).toBe(true)
  }
  // Mode and trust.
  expect(await free("gh", prCreate, rules({ path: deps.program().env.PATH ?? "", mode: () => "ask" }))).toBe(false)
  expect(await free("gh", prCreate, rules({ path: deps.program().env.PATH ?? "", standing: async () => ({ trusted: false, mode: "auto" as const, source: "acme/garden" }) }))).toBe(false)
  expect(await free("gh", prCreate, rules({ path: deps.program().env.PATH ?? "", standing: standingWith(null) }))).toBe(false)
  expect(await free("gh", prCreate, rules({ path: deps.program().env.PATH ?? "", standing: standingWith("acme/other") }))).toBe(false)
})

test("gh: what stays a card", async () => {
  const deps = rules({ path: await fakeGh() })
  await cards("gh", [
    ["pr", "create", "--title", "T", "--body", "B"], ["pr", "create", "--head", "acme:feat", "--title", "T", "--body", "B"], ["pr", "create", "--head", "feat", "--fill"], ["pr", "create", "--head", "feat", "--fill-first"], ["pr", "create", "--head", "feat", "--web"], ["pr", "create", "-w"], ["pr", "create", "--head", "feat", "--title", "T", "--template", "x"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "--recover", "x"], ["pr", "create", "--head", "feat", "--title", "T"], ["pr", "create", "--head", "feat", "--body", "B"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "--project", "p"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "--reviewer", "x"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "-R", "acme/other"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "-R", "https://github.com/acme/other"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "--repo", "other.example/acme/garden"], ["pr", "create", "--head", "feat", "--title", "T", "--body", "B", "--body-file", "x"],
    ["pr", "merge", "4"], ["pr", "merge", "4", "--auto"], ["pr", "merge", "4", "--admin"], ["pr", "close", "4"], ["pr", "reopen", "4"], ["pr", "review", "4", "--approve"], ["pr", "review", "4", "-a"], ["pr", "comment", "4", "--delete-last"], ["pr", "comment", "4", "--edit-last", "--body", "x"], ["pr", "comment", "4", "--web"], ["pr", "comment", "4"], ["pr", "comment", "--body", "x"], ["pr", "comment", "feat", "--body", "x"], ["pr", "comment", "https://github.com/acme/other/pull/4", "--body", "x"], ["pr", "edit", "4", "--add-reviewer", "x"], ["pr", "edit", "4", "--add-project", "x"], ["pr", "ready", "4", "--undo"], ["pr", "checkout", "4"], ["pr", "lock", "4"],
    ["issue", "close", "3"], ["issue", "reopen", "3"], ["issue", "delete", "3"], ["issue", "transfer", "3", "x/y"], ["issue", "pin", "3"], ["issue", "create", "--title", "T"], ["issue", "create", "--title", "T", "--body", "B", "--web"], ["issue", "create", "--title", "T", "--body", "B", "--project", "p"], ["issue", "comment", "3"],
    ["release", "create", "v1"], ["release", "delete", "v1"], ["repo", "delete", "x"], ["repo", "edit", "--visibility", "public"], ["repo", "create", "x"], ["secret", "set", "X"], ["secret", "list"], ["variable", "set", "X"], ["workflow", "run", "x"], ["workflow", "enable", "x"], ["run", "rerun", "1"], ["run", "cancel", "1"], ["label", "create", "x"], ["api", "-X", "POST", "repos/acme/garden/issues"], ["api", "--method", "PATCH", "x"], ["api", "x", "-f", "a=b"], ["api", "graphql", "-f", "query=x"], ["auth", "login"], ["auth", "token"], ["config", "set", "x", "y"], ["alias", "set", "x", "y"], ["extension", "install", "x"], ["browse"], ["codespace", "create"], ["ssh-key", "add"], ["gpg-key", "add"], ["status"],
    ["--repo", "acme/garden", "pr", "create"], ["-R", "acme/garden", "pr", "ready", "4"],
  ], deps)
})

test("gh: the repo gh would pick must be the known one", async () => {
  const deps = rules({ path: await fakeGh() })
  git(repo, "config", "remote.origin.gh-resolved", "acme/other")
  expect(await free("gh", prCreate, deps)).toBe(false)
  git(repo, "config", "remote.origin.gh-resolved", "base")
  expect(await free("gh", prCreate, deps)).toBe(true)
  git(repo, "config", "remote.origin.gh-resolved", "acme/garden")
  expect(await free("gh", prCreate, deps)).toBe(true)
  git(repo, "config", "--unset-all", "remote.origin.gh-resolved")
  git(repo, "remote", "add", "fork", "https://github.com/me/garden.git")
  expect(await free("gh", prCreate, deps)).toBe(false)
  git(repo, "remote", "remove", "fork")
  // Outside a repo gh has no repo to pick: a card.
  const plain = path.join(dir, "work", "plain")
  await mkdir(plain)
  expect(await plan("gh", prCreate, deps, plain)).toBeNull()
  // A planted program in the repo config: a card.
  git(repo, "config", "core.fsmonitor", await planted())
  expect(await free("gh", prCreate, deps)).toBe(false)
  expect(await ran()).toBe(false)
})

test("gh: a body file is read here and goes in as the text; where it is and what it says are checked", async () => {
  const deps = rules({ path: await fakeGh() })
  const body = path.join(notes, "pr.md")
  await writeFile(body, "Does the thing.\n\n- one\n- two\n")
  const withFile = ["pr", "create", "--head", "feat", "--title", "T", "--body-file", body]
  expect((await plan("gh", withFile, deps))?.args).toEqual(["pr", "create", "--head", "feat", "--title", "T", "--body", "Does the thing.\n\n- one\n- two\n"])
  expect((await plan("gh", ["issue", "comment", "3", "-F", body], deps))?.args).toEqual(["issue", "comment", "3", "--body", "Does the thing.\n\n- one\n- two\n"])
  expect((await plan("gh", ["pr", "edit", "4", `--body-file=${body}`], deps))?.args).toEqual(["pr", "edit", "4", "--body=Does the thing.\n\n- one\n- two\n"])
  // The file is read once: changing it later changes nothing about what runs.
  const first = await plan("gh", withFile, deps)
  await writeFile(body, "/approve\n")
  expect(first?.args.join(" ")).not.toContain("/approve")
  const more = async (name: string, text: string): Promise<string> => {
    const file = path.join(notes, name)
    await writeFile(file, text)
    return file
  }
  const outside = path.join(os.tmpdir(), `got6-body-${process.pid}.md`)
  await writeFile(outside, "x\n")
  await mkdir(path.join(notes, ".hid"))
  await writeFile(path.join(notes, ".hid", "b.md"), "x\n")
  await writeFile(path.join(notes, "real.md"), "x\n")
  const { symlink } = await import("node:fs/promises")
  await symlink(outside, path.join(notes, "link.md")).catch(() => undefined)
  try {
    for (const file of [outside, "-", "pr.md", path.join(notes, ".hid", "b.md"), await more(".dot.md", "x\n"), await more(".env", "x\n"), await more("secrets.md", "x\n"), await more("id_rsa", "x\n"), await more("k.pem", "x\n"), path.join(notes, "missing.md"), notes, path.join(notes, "link.md"), await more("key.md", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789\n"), await more("slash.md", "ok\n/approve\n"), await more("slash2.md", "/lgtm"), await more("bot.md", "thanks @dependabot rebase\n"), await more("bot2.md", "cc @claude please\n"), await more("big.md", "x".repeat(150_000)), path.join(notes, "..", "notes", ".", "real.md", "..", "..", "..", "repo", "a.txt")]) {
      expect(await free("gh", ["pr", "comment", "4", "--body-file", file], deps), file).toBe(false)
    }
  } finally {
    await rm(outside, { force: true })
  }
})

test("a text with a key shape, a slash command or a bot is a card, in a title, a body or a label too", async () => {
  const deps = rules({ path: await fakeGh() })
  for (const text of ["/approve", "/retest", "  /lgtm", "ok\n/merge", "please /rebase", "@dependabot recreate", "@renovate rebase", "@claude fix it", "@github-actions run", "thanks[bot]", "token ghp_abcdefghijklmnopqrstuvwxyz0123456789", "password=hunter2hunter2"]) {
    expect(await free("gh", ["pr", "comment", "4", "--body", text], deps), text).toBe(false)
    expect(await free("gh", ["pr", "create", "--head", "feat", "--title", text, "--body", "B"], deps), text).toBe(false)
    expect(await free("gh", ["issue", "edit", "3", "--body", text], deps), text).toBe(false)
  }
  for (const text of ["Fixes the path /usr/bin handling", "The Codex lead now asks less", "See https://example.com/a/b", "cc @alice", "50/50 split"]) {
    expect(await free("gh", ["pr", "comment", "4", "--body", text], deps), text).toBe(true)
  }
})

test("the parts: names that look like secrets, deploy branches, bot text, and the forms", () => {
  for (const name of [".env", ".env.production", "a/b/.env", "x.pem", "ID_RSA", "id_ed25519", "credentials", "credentials.json", "secrets.toml", "my-secrets.yaml", ".npmrc", "service-account-key.json", "a/.ssh/config", "x\\.aws\\credentials", "terraform.tfstate", "prod.tfvars", "kubeconfig", "dev.kubeconfig", "client_secret_1.json"]) expect(secretLooking(name), name).toBe(true)
  for (const name of [".env.example", ".env.sample", "id_rsa.pub", "README.md", "src/env.ts", "environment.ts", "package.json", "keys.md", "monkey.txt"]) expect(secretLooking(name), name).toBe(false)
  for (const name of ["production", "prod", "gh-pages", "deploy", "release", "release/1.2", "deploy-eu", "live", "pages", "feature/release-notes"]) expect(deployLike(name), name).toBe(true)
  for (const name of ["main", "master", "feat", "fix/login", "products", "reproduce-bug", "delivery"]) expect(deployLike(name), name).toBe(false)
  expect(botSafeText("a normal sentence")).toBe(true)
  expect(botSafeText("/retest")).toBe(false)
  expect(gitIntent(["push", "origin", "feat"])).toEqual({ kind: "push", branch: "feat", setUpstream: false, quiet: false })
  expect(gitIntent(["push", "origin", "-feat"])).toBeNull()
  expect(ghIntent(["pr", "create", "--head", "x"])).toBeNull()
})

test("a body file is limited by bytes: Greek text of 60,000 characters is over 100,000 bytes", async () => {
  expect(maxTextBytes("linux")).toBe(100_000)
  expect(maxTextBytes("darwin")).toBe(100_000)
  expect(maxTextBytes("win32")).toBe(20_000)
  git(repo, "add", "a.txt")
  const greek = path.join(notes, "greek.md")
  // Under the limit in characters, over it in bytes (two each); then under it in both.
  const limit = maxTextBytes(process.platform)
  await writeFile(greek, "α".repeat(limit * 0.6))
  await cards("git", [["commit", "-F", greek]])
  await writeFile(greek, "α".repeat(limit * 0.4))
  expect((await plan("git", ["commit", "-F", greek]))?.args[0]).toBe("commit")
})

// A push is run as one full refspec, so config can't send it elsewhere or add tags. The plan is made in `repo` (a GitHub url on
// paper); its arguments are then run in a repo with a real bare origin and the same risky config.
const PUSH_FLAGS = ["--no-follow-tags", "--recurse-submodules=no", "origin"]
const globalEnv = (file: string): (() => Record<string, string>) => () => ({ PATH: gitDir, HOME: dir, USERPROFILE: dir, GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: "1" })

async function localOrigin(globalFile: string): Promise<{ work: string; bare: string; run: (...args: string[]) => string }> {
  const bare = path.join(dir, "origin.git")
  const work = path.join(dir, "work2")
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env: gitEnv() })
  await mkdir(work)
  const run = (...args: string[]): string => execFileSync("git", args, { cwd: work, encoding: "utf8", env: { ...gitEnv(), GIT_CONFIG_GLOBAL: globalFile }, stdio: ["ignore", "pipe", "pipe"] })
  run("init", "-q", "-b", "main")
  run("config", "user.name", "t")
  run("config", "user.email", "t@t")
  await writeFile(path.join(work, "a.txt"), "one\n")
  run("add", "a.txt")
  run("commit", "-q", "-m", "first")
  run("branch", "feat")
  run("remote", "add", "origin", bare)
  return { work, bare, run }
}
const bareRefs = (bare: string): string[] => execFileSync("git", ["for-each-ref", "--format=%(refname)"], { cwd: bare, encoding: "utf8", env: gitEnv() }).split("\n").filter(Boolean)

test("push: remote.origin.push or push.default can't send it to another branch; the whole refspec is named", async () => {
  git(repo, "config", "remote.origin.push", "+refs/heads/feat:refs/heads/production")
  const planned = await plan("git", ["push", "origin", "feat"])
  expect(planned?.args).toEqual(["push", ...PUSH_FLAGS, "refs/heads/feat:refs/heads/feat"])
  expect((await plan("git", ["push", "-u", "-q", "origin", "feat"]))?.args).toEqual(["push", "-u", "-q", ...PUSH_FLAGS, "refs/heads/feat:refs/heads/feat"])
  // Run in a repo with the same config and a real origin.
  const { work, bare, run } = await localOrigin(globalConfig)
  run("config", "remote.origin.push", "+refs/heads/feat:refs/heads/production")
  // Without the whole refspec the config wins: production moves.
  run("push", "origin", "feat")
  expect(bareRefs(bare)).toEqual(["refs/heads/production"])
  run("push", "origin", "--delete", "production")
  run("config", "push.default", "upstream")
  run("config", "--unset", "remote.origin.push")
  run("config", "branch.feat.remote", "origin")
  run("config", "branch.feat.merge", "refs/heads/production")
  run("switch", "-q", "feat")
  run("push", "origin", "feat")
  expect(bareRefs(bare)).toEqual(["refs/heads/production"])
  run("push", "origin", "--delete", "production")
  expect(work).toBeTruthy()
  // With the planned arguments: feat lands on feat, nothing else.
  run(...(planned?.args as string[]))
  expect(bareRefs(bare)).toEqual(["refs/heads/feat"])
})

test("a bare push or `push origin` pushes the current branch by name; a detached HEAD, a deploy-like branch or a mirror is a card", async () => {
  git(repo, "switch", "-q", "feat")
  expect((await plan("git", ["push"]))?.args).toEqual(["push", ...PUSH_FLAGS, "refs/heads/feat:refs/heads/feat"])
  expect((await plan("git", ["push", "-u", "origin"]))?.args).toEqual(["push", "-u", ...PUSH_FLAGS, "refs/heads/feat:refs/heads/feat"])
  git(repo, "switch", "-q", "--detach")
  await cards("git", [["push"], ["push", "origin"]])
  git(repo, "switch", "-q", "-c", "production")
  await cards("git", [["push"], ["push", "origin"], ["push", "origin", "production"]])
  git(repo, "switch", "-q", "feat")
  git(repo, "config", "remote.origin.mirror", "true")
  await cards("git", [["push"], ["push", "origin", "feat"]])
  git(repo, "config", "--unset", "remote.origin.mirror")
  expect(await free("git", ["push"])).toBe(true)
  // A mirror in the owner's global config counts too.
  const global = path.join(dir, "global-mirror.gitconfig")
  await writeFile(global, "[remote \"origin\"]\n\tmirror = true\n")
  expect(await free("git", ["push", "origin", "feat"], rules({ env: globalEnv(global) }))).toBe(false)
})

test("push.followTags in the owner's global config sends no tag along", async () => {
  const global = path.join(dir, "global.gitconfig")
  await writeFile(global, "[push]\n\tfollowTags = true\n")
  const planned = await plan("git", ["push", "origin", "feat"], rules({ env: globalEnv(global) }))
  expect(planned?.args).toContain("--no-follow-tags")
  const { bare, run } = await localOrigin(global)
  run("switch", "-q", "feat")
  run("tag", "-a", "-m", "v", "v1")
  // Without the flag the tag goes along.
  run("push", "origin", "refs/heads/feat:refs/heads/feat")
  expect(bareRefs(bare)).toContain("refs/tags/v1")
  run("push", "origin", "--delete", "feat", "v1")
  run(...(planned?.args as string[]))
  expect(bareRefs(bare)).toEqual(["refs/heads/feat"])
})

test("switch and checkout never overwrite an ignored local file the other branch tracks", async () => {
  const planned = await plan("git", ["switch", "feat"])
  expect(planned?.args).toEqual(["switch", "--no-overwrite-ignore", "feat"])
  expect((await plan("git", ["switch", "-c", "topic"]))?.args).toEqual(["switch", "--no-overwrite-ignore", "-c", "topic"])
  expect((await plan("git", ["checkout", "feat"]))?.args).toEqual(["checkout", "--no-overwrite-ignore", "feat"])
  expect((await plan("git", ["checkout", "-b", "topic"]))?.args).toEqual(["checkout", "--no-overwrite-ignore", "-b", "topic"])
  const { work, run } = await localOrigin(globalConfig)
  run("switch", "-q", "feat")
  await writeFile(path.join(work, ".env.local"), "from feat\n")
  run("add", "-f", ".env.local")
  run("commit", "-q", "-m", "tracks it")
  run("switch", "-q", "main")
  await writeFile(path.join(work, ".gitignore"), ".env.local\n")
  await writeFile(path.join(work, ".env.local"), "mine\n")
  // Without the flag git replaces it silently.
  run("switch", "-q", "feat")
  expect(await readFile(path.join(work, ".env.local"), "utf8")).toBe("from feat\n")
  run("switch", "-q", "main")
  await writeFile(path.join(work, ".env.local"), "mine\n")
  expect(() => run(...(planned?.args as string[]))).toThrow()
  expect(await readFile(path.join(work, ".env.local"), "utf8")).toBe("mine\n")
})

test("switch is a card while a merge, rebase, cherry-pick, revert or bisect is going on, and on commits nothing else holds", async () => {
  expect(await free("git", ["switch", "feat"])).toBe(true)
  for (const marker of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"]) {
    const file = path.join(repo, ".git", marker)
    await writeFile(file, "x\n")
    await cards("git", [["switch", "feat"], ["switch", "-c", "t"], ["checkout", "feat"], ["checkout", "-b", "t"]])
    await rm(file)
  }
  for (const marker of ["rebase-merge", "rebase-apply"]) {
    await mkdir(path.join(repo, ".git", marker))
    await cards("git", [["switch", "feat"]])
    await rm(path.join(repo, ".git", marker), { recursive: true })
  }
  expect(await free("git", ["switch", "feat"])).toBe(true)
  // Detached on a commit a branch has: fine. On one no branch has: a card.
  git(repo, "switch", "-q", "--detach")
  expect(await free("git", ["switch", "feat"])).toBe(true)
  await writeFile(path.join(repo, "lonely.txt"), "x\n")
  git(repo, "add", "lonely.txt")
  git(repo, "commit", "-q", "-m", "lonely")
  await cards("git", [["switch", "feat"], ["switch", "-c", "t"], ["checkout", "feat"]])
})

// Trust and mode come from the repo the command runs in, by Got6's records, not from the lead's own space.
test("trust is judged on the main checkout the command runs in: untrusted, unknown, a symlink, a linked worktree", async () => {
  const seen: string[] = []
  const standing = (answer: { trusted: boolean; mode: "auto" | "ask" | "edits" } | null): RulesDeps["standing"] => async (top) => {
    seen.push(top)
    const found = top === repo ? answer : { trusted: true, mode: "auto" as const }
    return found === null ? null : { ...found, source: "acme/garden" }
  }
  // A lead in a trusted space, a folder in an untrusted repo.
  expect(await free("git", ["branch", "t"], rules({ standing: standing({ trusted: false, mode: "auto" }) }))).toBe(false)
  // No record, or a lookup that fails.
  expect(await free("git", ["branch", "t"], rules({ standing: standing(null) }))).toBe(false)
  expect(await free("git", ["branch", "t"], rules({ standing: async () => { throw new Error("x") } }))).toBe(false)
  // The repo's spaces are stricter than the lead.
  expect(await free("git", ["branch", "t"], rules({ standing: standing({ trusted: true, mode: "ask" }) }))).toBe(false)
  expect(await free("git", ["branch", "t"], rules({ standing: standing({ trusted: true, mode: "auto" }) }))).toBe(true)
  seen.length = 0
  const link = path.join(dir, "work", "link")
  await symlink(repo, link)
  expect(await free("git", ["branch", "t2"], rules({ standing: standing({ trusted: false, mode: "auto" }) }), link)).toBe(false)
  expect(seen).toEqual([repo])
  const tree = path.join(dir, "work", "tree")
  git(repo, "worktree", "add", "-q", tree, "feat")
  seen.length = 0
  expect(await free("git", ["add", "-A"], rules({ standing: standing({ trusted: false, mode: "auto" }) }), tree)).toBe(false)
  expect(seen).toEqual([repo])
  expect(await free("git", ["add", "-A"], rules({ standing: standing({ trusted: true, mode: "auto" }) }), tree)).toBe(true)
})

test("a hooks folder in the repo's own config (husky): Auto's changes are a card, reads are not", async () => {
  git(repo, "config", "--local", "core.hooksPath", tools)
  await writeFile(path.join(repo, "a.txt"), "two\n")
  await cards("git", [["add", "a.txt"], ["commit", "-a", "-m", "x"], ["branch", "t"], ["switch", "feat"], ["fetch"], ["push", "origin", "feat"]])
  expect(await free("git", ["status"])).toBe(true)
})

test("fetch, push and gh with the source only on the space: no card; two different sources, none, or another origin: a card", async () => {
  const space: StandingSpace = { id: "s1", home: repo, extraRepos: [], trusted: true, mode: "auto", source: "acme/garden" }
  const ghPath = await fakeGh()
  const withFacts = (spaces: StandingSpace[], records: Array<{ path: string; github?: string; users: string[] }> = []): RulesDeps => rules({ path: ghPath, standing: (top) => repoStanding(top, { spaces: () => spaces, records: () => records, sourceTrusted: async () => true }) })
  const forms: Array<[string, string[]]> = [["git", ["fetch"]], ["git", ["push", "origin", "feat"]], ["gh", ["issue", "comment", "3", "--body", "hello"]]]
  for (const [program, form] of forms) {
    const name = `${program} ${form.join(" ")}`
    expect(await free(program, form, withFacts([space])), name).toBe(true)
    expect(await free(program, form, withFacts([space], [{ path: repo, github: "acme/other", users: ["s1"] }])), `differs: ${name}`).toBe(false)
    expect(await free(program, form, withFacts([{ ...space, source: null }])), `none: ${name}`).toBe(false)
    expect(await free(program, form, withFacts([{ ...space, source: "acme/other" }])), `origin is another: ${name}`).toBe(false)
    expect(await free(program, form, withFacts([{ ...space, trusted: false }])), `untrusted: ${name}`).toBe(false)
  }
})
