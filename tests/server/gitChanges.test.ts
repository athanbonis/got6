import { expect, test } from "vitest"
import { baseCandidates, countText, cutDiff, mergeChanges, newFileDiff, parseLog, parseNameStatus, parseNumstat, parseUntracked } from "../../src/server/core/gitChanges.js"

test("reads name-status with renames, copies and type changes", () => {
  const z = "M\0src/a.ts\0A\0new.txt\0D\0gone.md\0R087\0old/b.ts\0new/b.ts\0T\0link\0C100\0x.ts\0y.ts\0U\0conflict.ts\0"
  expect(parseNameStatus(z)).toEqual([
    { status: "modified", path: "src/a.ts", oldPath: null },
    { status: "added", path: "new.txt", oldPath: null },
    { status: "deleted", path: "gone.md", oldPath: null },
    { status: "renamed", path: "new/b.ts", oldPath: "old/b.ts" },
    { status: "modified", path: "link", oldPath: null },
    { status: "added", path: "y.ts", oldPath: null },
    { status: "modified", path: "conflict.ts", oldPath: null },
  ])
  expect(parseNameStatus("")).toEqual([])
})

test("reads numstat with renames and binary files", () => {
  const z = "3\t1\tsrc/a.ts\0-\t-\timg.png\0" + "5\t0\t\0old/b.ts\0new/b.ts\0"
  const stats = parseNumstat(z)
  expect(stats.get("src/a.ts")).toEqual({ added: 3, removed: 1, binary: false })
  expect(stats.get("img.png")).toEqual({ added: null, removed: null, binary: true })
  expect(stats.get("new/b.ts")).toEqual({ added: 5, removed: 0, binary: false })
  expect(stats.size).toBe(3)
})

test("takes only untracked entries from porcelain status, skipping a rename's second path", () => {
  const z = " M src/a.ts\0R  new.ts\0?? old.ts\0?? notes/todo.md\0?? dir with space/x\0A  added.ts\0"
  expect(parseUntracked(z)).toEqual(["notes/todo.md", "dir with space/x"])
  expect(parseUntracked("?? a\0R  b\0c\0?? d\0")).toEqual(["a", "d"])
})

test("reads log records", () => {
  const z = "abc1234\x1f1700000000\x1fFix the thing\0def5678\x1f1700000100\x1fSubject with\x1fodd char\0"
  expect(parseLog(z)).toEqual([
    { sha: "abc1234", at: 1_700_000_000_000, subject: "Fix the thing" },
    { sha: "def5678", at: 1_700_000_100_000, subject: "Subject with\x1fodd char" },
  ])
  expect(parseLog("\n")).toEqual([])
})

test("merges diff entries with counts and adds untracked files", () => {
  const files = mergeChanges(
    [
      { status: "modified", path: "b.ts", oldPath: null },
      { status: "renamed", path: "a/new.ts", oldPath: "a/old.ts" },
    ],
    new Map([
      ["b.ts", { added: 2, removed: 1, binary: false }],
      ["a/new.ts", { added: 0, removed: 0, binary: false }],
    ]),
    [
      { path: "c.txt", counts: { added: 4, removed: 0, binary: false } },
      { path: "b.ts", counts: null },
      { path: "big.bin", counts: null },
    ],
  )
  expect(files).toEqual([
    { path: "a/new.ts", oldPath: "a/old.ts", status: "renamed", added: 0, removed: 0, binary: false, untracked: false },
    { path: "b.ts", oldPath: null, status: "modified", added: 2, removed: 1, binary: false, untracked: false },
    { path: "big.bin", oldPath: null, status: "added", added: null, removed: null, binary: false, untracked: true },
    { path: "c.txt", oldPath: null, status: "added", added: 4, removed: 0, binary: false, untracked: true },
  ])
})

test("lists the refs to try for the default branch, local first", () => {
  expect(baseCandidates("refs/remotes/origin/develop", "main")).toEqual([
    "refs/heads/develop",
    "refs/remotes/origin/develop",
    "refs/heads/main",
    "refs/remotes/origin/main",
    "refs/heads/master",
    "refs/remotes/origin/master",
  ])
  expect(baseCandidates(null, null)).toEqual(["refs/heads/main", "refs/remotes/origin/main", "refs/heads/master", "refs/remotes/origin/master"])
  // Odd names are skipped, never passed to git.
  expect(baseCandidates("refs/remotes/origin/-x", "--upload-pack=y")).toEqual(["refs/heads/main", "refs/remotes/origin/main", "refs/heads/master", "refs/remotes/origin/master"])
})

test("counts text lines and spots binary content", () => {
  expect(countText(Buffer.from("a\nb\n"))).toEqual({ added: 2, removed: 0, binary: false })
  expect(countText(Buffer.from("a\nb"))).toEqual({ added: 2, removed: 0, binary: false })
  expect(countText(Buffer.from(""))).toEqual({ added: 0, removed: 0, binary: false })
  expect(countText(Buffer.from([0x61, 0x00, 0x62]))).toEqual({ added: null, removed: null, binary: true })
})

test("writes a new file's diff", () => {
  expect(newFileDiff("notes.md", "one\ntwo\n")).toBe("--- /dev/null\n+++ b/notes.md\n@@ -0,0 +1,2 @@\n+one\n+two\n")
  expect(newFileDiff("x", "last")).toBe("--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+last\n\\ No newline at end of file\n")
  expect(newFileDiff("empty", "")).toBe("--- /dev/null\n+++ b/empty\n")
  expect(newFileDiff("crlf", "a\r\nb\r\n")).toBe("--- /dev/null\n+++ b/crlf\n@@ -0,0 +1,2 @@\n+a\r\n+b\r\n")
})

test("cuts a diff at the last whole line under the limit", () => {
  expect(cutDiff("aaa\nbbb\nccc\n", 100)).toEqual({ text: "aaa\nbbb\nccc\n", cut: false })
  expect(cutDiff("aaa\nbbb\nccc\n", 9)).toEqual({ text: "aaa\nbbb\n", cut: true })
  expect(cutDiff("aaaaaaaa", 4)).toEqual({ text: "aaaa", cut: true })
})
