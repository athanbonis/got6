import { expect, test } from "vitest"
import { isAgentChanges, isFileDiff, type ChangeStatus } from "../../src/shared/changes.js"
import { changesErrorFrom, changesErrorText, countsText, diffRows, pairRows, statusMark } from "../../web/src/changesView.js"

const DIFF = [
  "diff --git a/a.ts b/a.ts",
  "index 1..2 100644",
  "--- a/a.ts",
  "+++ b/a.ts",
  "@@ -1,4 +1,4 @@ function x",
  " keep",
  "-old one",
  "-old two",
  "+new one",
  " end",
  "\\ No newline at end of file",
  "",
].join("\n")

test("reads a unified diff into numbered rows", () => {
  expect(diffRows(DIFF)).toEqual([
    { kind: "meta", text: "diff --git a/a.ts b/a.ts", old: null, new: null },
    { kind: "meta", text: "index 1..2 100644", old: null, new: null },
    { kind: "meta", text: "--- a/a.ts", old: null, new: null },
    { kind: "meta", text: "+++ b/a.ts", old: null, new: null },
    { kind: "hunk", text: "@@ -1,4 +1,4 @@ function x", old: null, new: null },
    { kind: "context", text: "keep", old: 1, new: 1 },
    { kind: "del", text: "old one", old: 2, new: null },
    { kind: "del", text: "old two", old: 3, new: null },
    { kind: "add", text: "new one", old: null, new: 2 },
    { kind: "context", text: "end", old: 4, new: 3 },
    { kind: "note", text: "\\ No newline at end of file", old: null, new: null },
  ])
  expect(diffRows("")).toEqual([])
})

test("a second file's header after a hunk is meta again", () => {
  const rows = diffRows("@@ -1 +1 @@\n-a\n+b\ndiff --git a/c b/c\n--- a/c\n+++ b/c\n@@ -0,0 +1 @@\n+c\n")
  expect(rows.map((row) => row.kind)).toEqual(["hunk", "del", "add", "meta", "meta", "meta", "hunk", "add"])
  expect(rows.at(-1)).toEqual({ kind: "add", text: "c", old: null, new: 1 })
})

test("pairs removed and added lines side by side", () => {
  const pairs = pairRows(diffRows(DIFF).slice(4))
  expect(pairs.map((pair) => [pair.left?.text ?? null, pair.right?.text ?? null, pair.wide])).toEqual([
    ["@@ -1,4 +1,4 @@ function x", null, true],
    ["keep", "keep", false],
    ["old one", "new one", false],
    ["old two", null, false],
    ["end", "end", false],
    ["\\ No newline at end of file", null, true],
  ])
})

test("short marks and counts", () => {
  const statuses: ChangeStatus[] = ["added", "modified", "deleted", "renamed"]
  expect(statuses.map(statusMark)).toEqual(["A", "M", "D", "R"])
  expect(countsText({ added: 3, removed: 1, binary: false })).toBe("+3 −1")
  expect(countsText({ added: null, removed: null, binary: true })).toBe("binary")
  expect(countsText({ added: null, removed: null, binary: false })).toBe("")
})

test("errors from the routes have a plain line", () => {
  expect(changesErrorFrom(404, { error: "no_checkout" })).toBe("no_checkout")
  expect(changesErrorFrom(404, { error: "not_found" })).toBe("gone")
  expect(changesErrorFrom(404, { error: "not_changed" })).toBe("not_changed")
  expect(changesErrorFrom(500, null)).toBe("failed")
  expect(changesErrorText("no_checkout")).toBe("This agent has no git checkout.")
  expect(changesErrorText("gone")).toBe("This agent is no longer running.")
  expect(changesErrorText("not_changed")).toBe("That file has no changes now. Refresh the list.")
  expect(changesErrorText("failed")).toBe("Could not read the changes. Try again.")
})

test("guards accept what the routes send and refuse the rest", () => {
  const file = { path: "a.ts", oldPath: null, status: "modified", added: 1, removed: 0, binary: false, untracked: false }
  const changes = { branch: "worktree-x", base: { ref: "main", sha: "abc" }, files: [file], commits: [{ sha: "abc1234", subject: "s", at: 1 }], truncated: false }
  expect(isAgentChanges(changes)).toBe(true)
  expect(isAgentChanges({ ...changes, files: [{ ...file, status: "copied" }] })).toBe(false)
  expect(isAgentChanges({ ...changes, base: null })).toBe(false)
  expect(isFileDiff({ path: "a.ts", binary: false, text: "", cut: false })).toBe(true)
  expect(isFileDiff({ path: "a.ts", binary: false, text: null, cut: false })).toBe(false)
})
