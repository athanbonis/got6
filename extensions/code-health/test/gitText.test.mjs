import assert from "node:assert/strict"
import { test } from "node:test"
import { parseAddedLines, parseCatFile, parseChurn, parseNameStatus, parseWorktrees } from "../lib/gitText.mjs"

test("parseWorktrees: branches and detached heads; bare and prunable left out", () => {
  const text = "worktree C:/src/app\nHEAD aaa\nbranch refs/heads/main\n\nworktree C:/src/app/.worktrees/fix\nHEAD bbb\nbranch refs/heads/feature/fix\n\nworktree C:/src/old\nHEAD ccc\ndetached\n\nworktree C:/gone\nHEAD ddd\nbranch refs/heads/x\nprunable gitdir file points to non-existent location\n\nworktree C:/bare\nbare\n"
  assert.deepEqual(parseWorktrees(text), [
    { path: "C:/src/app", head: "aaa", branch: "main" },
    { path: "C:/src/app/.worktrees/fix", head: "bbb", branch: "feature/fix" },
    { path: "C:/src/old", head: "ccc", branch: null },
  ])
})

test("parseNameStatus: renames carry the old path", () => {
  assert.deepEqual(parseNameStatus("M\0src/a.ts\0R087\0old/b.cs\0new/b.cs\0A\0c.py\0D\0d.go\0"), [
    { status: "M", path: "src/a.ts" },
    { status: "R", old: "old/b.cs", path: "new/b.cs" },
    { status: "A", path: "c.py" },
    { status: "D", path: "d.go" },
  ])
})

test("parseAddedLines: new line numbers per file from -U0 hunks", () => {
  const diff = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3 +3,2 @@\n-x\n+y\n+z\n@@ -10,0 +12 @@\n+w\ndiff --git a/gone.ts b/gone.ts\n--- a/gone.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-q\n"
  assert.deepEqual([...parseAddedLines(diff)], [["a.ts", [3, 4, 12]]])
})

test("parseChurn: commits per path, a path once per commit", () => {
  const log = "@@1\n\na.ts\nb.ts\n@@2\n\na.ts\n@@3\na.ts\na.ts\n"
  assert.deepEqual([...parseChurn(log)], [["a.ts", 3], ["b.ts", 1]])
})

test("parseCatFile: blobs in order, missing and binary ones as null", () => {
  const out = Buffer.concat([Buffer.from("abc blob 5\nhello\n"), Buffer.from("x:y missing\n"), Buffer.from("def blob 3\n"), Buffer.from([1, 0, 2]), Buffer.from("\n")])
  assert.deepEqual(parseCatFile(out, 3), ["hello", null, null])
})
