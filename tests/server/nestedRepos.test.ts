import path from "node:path"
import { expect, test } from "vitest"
import type { GitResult, GitRunner } from "../../src/server/core/git.js"
import { inspectNested, nestedPhrase, nestedState, parseStatus, untrackedFolders } from "../../src/server/worktrees/nestedRepos.js"

const ok = (stdout = ""): GitResult => ({ code: 0, stdout, stderr: "" })
const failed: GitResult = { code: 128, stdout: "", stderr: "fatal" }
const SAFE = { status: ok(), unpushed: ok("0\n"), stash: ok() }

test("parses porcelain -z, skipping a rename's old path", () => {
  const entries = parseStatus(" M a.ts\0R  new.ts\0old.ts\0?? team metrics/\0?? notes.txt\0")
  expect(entries).toEqual([
    { code: " M", path: "a.ts" },
    { code: "R ", path: "new.ts" },
    { code: "??", path: "team metrics/" },
    { code: "??", path: "notes.txt" },
  ])
  expect(untrackedFolders(entries)).toEqual(["team metrics"])
  expect(parseStatus("")).toEqual([])
})

test("a nested repo is safe only when clean, pushed and with no stashes", () => {
  expect(nestedState(SAFE)).toBe("safe")
  expect(nestedState({ ...SAFE, status: ok("?? x\n") })).toBe("uncommitted")
  expect(nestedState({ ...SAFE, unpushed: ok("2\n") })).toBe("unpushed")
  expect(nestedState({ ...SAFE, stash: ok("stash@{0}: WIP\n") })).toBe("stashed")
  expect(nestedState({ ...SAFE, unpushed: failed })).toBe("unknown")
  expect(nestedState({ ...SAFE, unpushed: ok("nope") })).toBe("unknown")
  expect(nestedState({ ...SAFE, stash: failed })).toBe("unknown")
})

test("phrases name the clone", () => {
  expect(nestedPhrase({ name: "TeamMetrics", state: "uncommitted" })).toBe("uncommitted changes in TeamMetrics (a separate clone)")
  expect(nestedPhrase({ name: "TeamMetrics", state: "unpushed" })).toBe("commits not pushed in TeamMetrics (a separate clone)")
  expect(nestedPhrase({ name: "TeamMetrics", state: "stashed" })).toBe("stashed changes in TeamMetrics (a separate clone)")
  expect(nestedPhrase({ name: "TeamMetrics", state: "unknown" })).toBe("a separate clone in TeamMetrics that could not be checked")
})

test("only folders with their own .git are asked, in their own folder", async () => {
  const root = path.resolve("wt")
  const calls: string[] = []
  const git: GitRunner = async (cwd, args) => {
    calls.push(`${path.relative(root, cwd)}: ${args[0]}`)
    if (cwd.endsWith("dirty") && args[0] === "status") return ok(" M a.ts\n")
    return args[0] === "rev-list" ? ok("0\n") : ok()
  }
  const isRepo = (folder: string): boolean => !folder.endsWith("plain")
  const repos = await inspectNested(git, root, ["clean", "dirty", "plain"], isRepo)
  expect(repos).toEqual([
    { name: "clean", state: "safe" },
    { name: "dirty", state: "uncommitted" },
  ])
  expect(calls.some((call) => call.startsWith("plain"))).toBe(false)
  expect(calls.filter((call) => call.startsWith("clean"))).toEqual(["clean: status", "clean: rev-list", "clean: stash"])
})
