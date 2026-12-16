import { expect, test } from "vitest"
import { hasSubmodule, repoConfigVerdict } from "../../src/server/lead/repoConfig.js"
import { readOnlyEnv } from "../../src/server/lead/readEnv.js"

const entry = (scope: string, key: string, value?: string): string => `${scope}\0${key}${value === undefined ? "" : `\n${value}`}\0`

test("an ordinary repo config is fine", () => {
  const text = [entry("global", "core.pager", "less"), entry("local", "core.bare", "false"), entry("local", "remote.origin.url", "git@github.com:o/r.git"), entry("local", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"), entry("local", "branch.main.remote", "origin"), entry("local", "user.name", "x"), entry("command", "core.fsmonitor", "false")].join("")
  expect(repoConfigVerdict(text)).toEqual({ ok: true })
  expect(repoConfigVerdict("")).toEqual({ ok: true })
})

test("repo keys that start a program, or that are not known, are not fine", () => {
  for (const key of ["core.fsmonitor", "core.pager", "core.sshCommand", "core.hooksPath", "core.editor", "core.askPass", "core.gitProxy", "core.worktree", "core.alternateRefsCommand", "diff.external", "diff.foo.command", "diff.foo.textconv", "filter.foo.clean", "filter.foo.smudge", "filter.foo.process", "gpg.program", "gpg.ssh.program", "gpg.x509.program", "credential.helper", "include.path", "includeIf.gitdir:/x.path", "remote.origin.uploadpack", "remote.origin.promisor", "remote.origin.vcs", "extensions.partialClone", "submodule.x.update", "alias.st", "pager.log", "sequence.editor", "log.showSignature", "uploadpack.packObjectsHook", "merge.tool", "difftool.x.cmd", "web.browser", "something.unknown"]) {
    expect(repoConfigVerdict(entry("local", key, "x")), key).toEqual({ ok: false, key: key.toLowerCase() })
    expect(repoConfigVerdict(entry("worktree", key, "x")), key).toMatchObject({ ok: false })
  }
})

test("a repo's own hooks folder is fine only when hooks are off, and nothing else becomes fine", () => {
  for (const scope of ["local", "worktree"]) {
    expect(repoConfigVerdict(entry(scope, "core.hooksPath", ".husky/_"), true)).toEqual({ ok: true })
    expect(repoConfigVerdict(entry(scope, "core.hooksPath", ".husky/_"))).toEqual({ ok: false, key: "core.hookspath" })
  }
  expect(repoConfigVerdict(entry("local", "core.hooksPath", "x") + entry("local", "core.pager", "x"), true)).toEqual({ ok: false, key: "core.pager" })
})

test("the owner's own system and global config is trusted, the repo's is not", () => {
  expect(repoConfigVerdict(entry("global", "core.fsmonitor", "x") + entry("system", "filter.lfs.clean", "git-lfs clean"))).toEqual({ ok: true })
  expect(repoConfigVerdict(entry("local", "filter.lfs.clean", "x"))).toMatchObject({ ok: false })
  expect(repoConfigVerdict(entry("somewhere", "core.bare", "false"))).toMatchObject({ ok: false })
})

test("a remote url that names a remote helper is not fine", () => {
  expect(repoConfigVerdict(entry("local", "remote.origin.url", "ext::sh -c touch x"))).toMatchObject({ ok: false })
  expect(repoConfigVerdict(entry("local", "remote.o.pushurl", "foo::bar"))).toMatchObject({ ok: false })
})

test("a submodule in the index is found", () => {
  expect(hasSubmodule("100644 abc 0\ta.txt\0")).toBe(false)
  expect(hasSubmodule("100644 abc 0\ta.txt\u0000160000 def 0\tsub\u0000")).toBe(true)
})

test("the no-card environment drops redirects and sets fixed git config", () => {
  const out = readOnlyEnv({ PATH: "/usr/bin::rel:/bin", GIT_EXEC_PATH: "/x", GIT_DIR: "/x", git_external_diff: "x", GIT_SSH_COMMAND: "x", GIT_TRACE: "/tmp/f", GIT_TRACE2_EVENT: "/tmp/g", GH_HOST: "evil", GH_REPO: "a/b", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "a.b", GIT_CONFIG_VALUE_0: "c", GIT_CONFIG_PARAMETERS: "'a.b=c'", HOME: "/h", GH_TOKEN: "keep" }, "linux")
  expect(out.PATH).toBe("/usr/bin:/bin")
  for (const name of ["GIT_EXEC_PATH", "GIT_DIR", "git_external_diff", "GIT_SSH_COMMAND", "GIT_TRACE", "GIT_TRACE2_EVENT", "GH_HOST", "GH_REPO", "GIT_CONFIG_PARAMETERS"]) expect(out[name], name).toBeUndefined()
  expect(out.HOME).toBe("/h")
  expect(out.GH_TOKEN).toBe("keep")
  const count = Number(out.GIT_CONFIG_COUNT)
  const pairs = new Map(Array.from({ length: count }, (_, at) => [out[`GIT_CONFIG_KEY_${at}`], out[`GIT_CONFIG_VALUE_${at}`]]))
  expect(pairs.get("core.fsmonitor")).toBe("false")
  expect(pairs.get("safe.bareRepository")).toBe("explicit")
  expect(pairs.has("a.b")).toBe(false)
  expect(out.GIT_OPTIONAL_LOCKS).toBe("0")
  expect(out.GIT_NO_LAZY_FETCH).toBe("1")
})
