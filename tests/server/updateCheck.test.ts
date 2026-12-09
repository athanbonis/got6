import { expect, test } from "vitest"
import { checkForUpdate } from "../../src/server/updateCheck.js"
import type { UpdateResult } from "../../src/server/update.js"

function fake(script: Record<string, UpdateResult>, packageVersion = "0.0.0") {
  const calls: string[] = []
  const run = async (program: string, args: string[], cwd: string): Promise<UpdateResult> => {
    expect(program).toBe("git")
    expect(cwd).toBe("/repo")
    const key = args.join(" ")
    calls.push(key)
    return script[key] ?? { code: 0, output: "" }
  }
  return { deps: { run, root: "/repo", packageVersion }, calls }
}

const ok = (output: string): UpdateResult => ({ code: 0, output })

test("stable: a newer vX.Y.Z tag than the running version is an update; milestone tags are not", async () => {
  const { deps, calls } = fake({ "tag --list v*": ok("v1-old\nv0.1.0\nv0.2.0\n"), "merge-base --is-ancestor refs/tags/v0.2.0 HEAD": { code: 1, output: "" } })
  expect(await checkForUpdate("stable", deps)).toEqual({ ok: true, found: { channel: "stable", available: true, current: "v0.0.0", next: "v0.2.0" } })
  expect(calls[0]).toBe("fetch --tags origin")
})

test("stable: the release tag on HEAD is the running version", async () => {
  const { deps } = fake({ "tag --list v*": ok("v0.1.0\nv0.2.0"), "tag --points-at HEAD": ok("v1-old\nv0.2.0\n") })
  expect(await checkForUpdate("stable", deps)).toEqual({ ok: true, found: { channel: "stable", available: false, current: "v0.2.0", next: "v0.2.0" } })
})

test("stable: a checkout that already contains the release has nothing to update", async () => {
  const { deps } = fake({ "tag --list v*": ok("v0.1.0"), "merge-base --is-ancestor refs/tags/v0.1.0 HEAD": ok("") })
  expect(await checkForUpdate("stable", deps)).toMatchObject({ ok: true, found: { available: false, next: "v0.1.0" } })
})

test("stable: no release yet", async () => {
  const { deps } = fake({ "tag --list v*": ok("v1\nv2-x\n") })
  expect(await checkForUpdate("stable", deps)).toEqual({ ok: true, found: { channel: "stable", available: false, current: "v0.0.0", next: null } })
})

test("latest: HEAD behind origin/main is an update", async () => {
  const { deps } = fake({ "rev-parse --short HEAD": ok("aaa1111\n"), "rev-parse --short refs/remotes/origin/main": ok("bbb2222\n"), "rev-list --count HEAD..refs/remotes/origin/main": ok("3\n") })
  expect(await checkForUpdate("latest", deps)).toEqual({ ok: true, found: { channel: "latest", available: true, current: "aaa1111", next: "bbb2222" } })
  const level = fake({ "rev-parse --short HEAD": ok("aaa1111"), "rev-parse --short refs/remotes/origin/main": ok("aaa1111"), "rev-list --count HEAD..refs/remotes/origin/main": ok("0") })
  expect(await checkForUpdate("latest", level.deps)).toMatchObject({ ok: true, found: { available: false } })
})

test("a failed fetch is a quiet failure, not an update", async () => {
  const { deps, calls } = fake({ "fetch --tags origin": { code: 128, output: "fatal: could not read from remote\n" } })
  expect(await checkForUpdate("stable", deps)).toEqual({ ok: false, error: "git fetch failed: fatal: could not read from remote" })
  expect(calls).toEqual(["fetch --tags origin"])
})
