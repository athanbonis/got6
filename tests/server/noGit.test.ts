import { afterEach, beforeEach, expect, test } from "vitest"
import { runGit, runGitBounded } from "../../src/server/core/git.js"
import { runUpdateStep } from "../../src/server/updates/updateRunner.js"
import { findOnPath } from "../../src/server/settings/setupChecks.js"
import { makeTempDir } from "./tempDir.js"

// A PATH that holds no git: every git call answers with a failure and never throws.
let empty: string
let saved: string | undefined

beforeEach(async () => {
  empty = await makeTempDir("got6-nogit-")
  saved = process.env.PATH
  process.env.PATH = empty
})
afterEach(() => {
  if (saved === undefined) delete process.env.PATH
  else process.env.PATH = saved
})

test("git missing: the runners fail soft instead of throwing", async () => {
  expect((await runGit(empty, ["status"])).code).not.toBe(0)
  expect(await runGitBounded(empty, ["status"], 1000)).toMatchObject({ code: 1, stdout: "" })
  expect((await runUpdateStep("git", ["fetch", "origin"], empty)).code).not.toBe(0)
})

test("git missing: Setup's finder says not found", async () => {
  expect(await findOnPath("git", process.env, process.platform)).toBeNull()
})
