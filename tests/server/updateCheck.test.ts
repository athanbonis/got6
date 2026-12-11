import { expect, test } from "vitest"
import { checkForUpdate } from "../../src/server/updates/updateCheck.js"
import type { UpdateResult } from "../../src/server/updates/update.js"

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

function npmFake(result: UpdateResult, packageVersion = "0.5.0") {
  const calls: string[] = []
  const run = async (program: string, args: string[], cwd: string): Promise<UpdateResult> => {
    expect(program).toBe("npm")
    expect(cwd).toBe("/pkg")
    calls.push(args.join(" "))
    return result
  }
  return { deps: { run, root: "/pkg", packageVersion, source: "npm" as const }, calls }
}

const tags = (latest: string, preview?: string): UpdateResult => ok(JSON.stringify({ latest, ...(preview === undefined ? {} : { preview }) }))

test("npm install: a newer release on npm is an update, on either channel; git is never run", async () => {
  const { deps, calls } = npmFake(tags("0.6.0"))
  expect(await checkForUpdate("stable", deps)).toEqual({ ok: true, found: { channel: "stable", available: true, current: "v0.5.0", next: "v0.6.0" } })
  expect(await checkForUpdate("latest", deps)).toEqual({ ok: true, found: { channel: "latest", available: true, current: "v0.5.0", next: "v0.6.0" } })
  expect(calls).toEqual(["view @got6/cli dist-tags --json", "view @got6/cli dist-tags --json"])
})

test("npm install: the same or an older version is no update; npm warnings are skipped", async () => {
  expect(await checkForUpdate("stable", npmFake(ok(`npm warn config something\n${JSON.stringify({ latest: "0.5.0" })}\n`)).deps)).toMatchObject({ ok: true, found: { available: false, next: "v0.5.0" } })
  expect(await checkForUpdate("stable", npmFake(tags("0.4.9")).deps)).toMatchObject({ ok: true, found: { available: false } })
})

test("npm install: stable ignores preview builds; Preview takes the newer of the two tags", async () => {
  expect(await checkForUpdate("stable", npmFake(tags("0.5.0", "0.6.0-preview.2")).deps)).toMatchObject({ ok: true, found: { available: false, next: "v0.5.0" } })
  expect(await checkForUpdate("latest", npmFake(tags("0.5.0", "0.6.0-preview.2")).deps)).toMatchObject({ ok: true, found: { available: true, next: "v0.6.0-preview.2" } })
  // The release made after the last preview build wins over it.
  expect(await checkForUpdate("latest", npmFake(tags("0.6.0", "0.6.0-preview.2"), "0.6.0-preview.2").deps)).toMatchObject({ ok: true, found: { available: true, current: "v0.6.0-preview.2", next: "v0.6.0" } })
  // A preview build is ahead of the release before it, so stable offers no step back.
  expect(await checkForUpdate("stable", npmFake(tags("0.5.0", "0.6.0-preview.2"), "0.6.0-preview.2").deps)).toMatchObject({ ok: true, found: { available: false } })
})

test("npm install: a failed lookup is a quiet failure", async () => {
  expect(await checkForUpdate("stable", npmFake({ code: 1, output: "npm error code E404\n" }).deps)).toEqual({ ok: false, error: "npm view failed: npm error code E404" })
  // The first error line says what went wrong; npm's last line only points at its log.
  const real = "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@got6%2fcli\nnpm error A complete log of this run can be found in: C:\\x.log\n"
  expect(await checkForUpdate("stable", npmFake({ code: 1, output: real }).deps)).toEqual({ ok: false, error: "npm view failed: npm error code E404" })
  expect(await checkForUpdate("stable", npmFake({ code: 1, output: "" }).deps)).toEqual({ ok: false, error: "npm view failed" })
  expect(await checkForUpdate("stable", npmFake(ok("not a version")).deps)).toEqual({ ok: false, error: "npm view gave no version" })
  expect(await checkForUpdate("stable", npmFake(tags("nope")).deps)).toEqual({ ok: false, error: "npm view gave no version" })
})

test("an install that is neither a checkout nor npm checks nothing and never fails", async () => {
  const calls: string[] = []
  const run = async (program: string): Promise<UpdateResult> => {
    calls.push(program)
    return { code: 1, output: "" }
  }
  expect(await checkForUpdate("stable", { run, root: "/app", packageVersion: "0.5.1", source: "other" })).toEqual({ ok: true, found: { channel: "stable", available: false, current: "v0.5.1", next: null } })
  expect(calls).toEqual([])
})
