import { expect, test } from "vitest"
import { parseByteRange } from "../../src/server/previews/byteRange.js"
import { pageFolderFor } from "../../src/server/previews/htmlPreview.js"
import { mkdir, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import { makeTempDir, removeTempDir } from "./tempDir.js"

test("a byte range: open end, a suffix, past the end, nonsense", () => {
  expect(parseByteRange(undefined, 100)).toBeNull()
  expect(parseByteRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 })
  expect(parseByteRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 })
  expect(parseByteRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 })
  expect(parseByteRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 })
  expect(parseByteRange("bytes=-500", 100)).toEqual({ start: 0, end: 99 })
  expect(parseByteRange("bytes=100-", 100)).toBe("unsatisfiable")
  expect(parseByteRange("bytes=-0", 100)).toBe("unsatisfiable")
  expect(parseByteRange("bytes=0-0", 0)).toBe("unsatisfiable")
  for (const bad of ["", "bytes=", "bytes=-", "bytes=5-2", "items=0-1", "bytes=0-1,4-5", "bytes=a-b"]) expect(parseByteRange(bad, 100), bad).toBeNull()
})

test("the page folder: wide below a plain root, the file's own folder under the managed root or when not asked", async () => {
  const dir = await realpath(await makeTempDir("got6-wide-"))
  try {
    const deep = path.join(dir, "space", "plan", "sub")
    await mkdir(deep, { recursive: true })
    await mkdir(path.join(dir, "space", ".git"), { recursive: true })
    const file = path.join(deep, "p.html")
    await writeFile(file, "x")
    const flat = path.join(dir, "space", "top.html")
    await writeFile(flat, "x")
    const space = path.join(dir, "space")
    expect(await pageFolderFor(file, [space])).toBe(deep)
    expect(await pageFolderFor(file, [space], {})).toBe(path.join(space, "plan"))
    expect(await pageFolderFor(flat, [space], {})).toBe(space)
    // Two roots: the deepest decides, and the managed one is never widened.
    expect(await pageFolderFor(file, [dir, space], { managedRoot: dir })).toBe(path.join(space, "plan"))
    expect(await pageFolderFor(file, [dir], { managedRoot: dir })).toBe(deep)
    // A dot name on the way refuses, as before.
    const dotted = path.join(space, ".git", "p.html")
    await writeFile(dotted, "x")
    expect(await pageFolderFor(dotted, [space], {})).toBeNull()
  } finally {
    await removeTempDir(dir)
  }
})
