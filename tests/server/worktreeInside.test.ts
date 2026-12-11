import { spawnSync } from "node:child_process"
import { mkdir, rm, symlink } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { isInside, isInsideReal } from "../../src/server/worktrees/worktreeCleanup.js"
import { makeTempDir } from "./tempDir.js"

const windows = process.platform === "win32"
let dir: string
let tree: string

beforeEach(async () => {
  dir = await makeTempDir("standup-inside-")
  tree = path.join(dir, "a long worktree folder")
  await mkdir(path.join(tree, "src"), { recursive: true })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// The 8.3 short form Windows gives for a folder, or null when the volume makes none.
function shortPath(folder: string): string | null {
  const out = spawnSync("cmd.exe", ["/d", "/s", "/c", `"for %I in ("${folder}") do @echo %~sI"`], { windowsVerbatimArguments: true, encoding: "utf8" }).stdout.trim()
  return out === "" || out.toLowerCase() === folder.toLowerCase() ? null : out
}

test("a folder inside, the root itself and a sibling", async () => {
  expect(await isInsideReal(path.join(tree, "src"), tree)).toBe(true)
  expect(await isInsideReal(tree, tree)).toBe(true)
  expect(await isInsideReal(`${tree}-other`, tree)).toBe(false)
})

test("a missing folder falls back to its plain path", async () => {
  expect(await isInsideReal(path.join(tree, "gone", "deeper"), tree)).toBe(true)
  expect(await isInsideReal(path.join(dir, "gone"), tree)).toBe(false)
})

test("a folder reached through a link counts as inside", async () => {
  const link = path.join(dir, "link")
  await symlink(tree, link, "junction")
  expect(await isInsideReal(path.join(link, "src"), tree)).toBe(true)
})

test.skipIf(!windows)("Windows: case does not matter", async () => {
  expect(await isInsideReal(path.join(tree, "src").toUpperCase(), tree)).toBe(true)
})

test.skipIf(!windows)("Windows: a folder in short 8.3 form counts as inside", async (context) => {
  const short = shortPath(path.join(tree, "src"))
  if (short === null) return context.skip()
  // As text the two paths differ.
  expect(isInside(short, tree)).toBe(false)
  expect(await isInsideReal(short, tree)).toBe(true)
})
