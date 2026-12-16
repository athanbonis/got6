import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_READ_MAX_BYTES, leadReadFileTool, readLeadFile } from "../../src/server/lead/leadReadFile.js"

let base: string
let root: string
let outside: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), "got6-read-")))
  root = path.join(base, "space")
  outside = path.join(base, "outside")
  await mkdir(path.join(root, "src"), { recursive: true })
  await mkdir(path.join(root, ".git"), { recursive: true })
  await mkdir(outside)
  await writeFile(path.join(root, "src", "a.ts"), "hello")
  await writeFile(path.join(root, ".env"), "SECRET=1")
  await writeFile(path.join(root, ".git", "config"), "x")
  await writeFile(path.join(outside, "b.txt"), "outside")
})
afterEach(() => rm(base, { recursive: true, force: true }))

test("a plain file inside an approved folder is read", async () => {
  expect(await readLeadFile(path.join(root, "src", "a.ts"), [root])).toEqual({ ok: true, text: "hello" })
})

test("dotfiles and dot folders are refused, also through a link", async () => {
  await symlink(path.join(root, ".env"), path.join(root, "src", "link.txt"))
  await symlink(path.join(root, ".git"), path.join(root, "src", "gitlink"))
  for (const target of [".env", ".git/config", "src/link.txt", "src/gitlink/config"]) {
    expect(await readLeadFile(path.join(root, target), [root])).toEqual({ ok: false, error: "not_allowed" })
  }
})

test("a link out of the approved folders is refused", async () => {
  await symlink(path.join(outside, "b.txt"), path.join(root, "src", "out.txt"))
  expect(await readLeadFile(path.join(root, "src", "out.txt"), [root])).toEqual({ ok: false, error: "not_allowed" })
})

test("a path outside the folders gets the same answer whether it exists or not", async () => {
  const there = await readLeadFile(path.join(outside, "b.txt"), [root])
  const gone = await readLeadFile(path.join(outside, "none.txt"), [root])
  const deep = await readLeadFile(path.join(outside, "none", "deeper.txt"), [root])
  expect(there).toEqual({ ok: false, error: "not_allowed" })
  expect(gone).toEqual(there)
  expect(deep).toEqual(there)
  expect(await readLeadFile(path.join(root, "src", "none.txt"), [root])).toEqual({ ok: false, error: "not_found" })
})

test("folders, relative paths, other kinds of path and big or binary files are refused", async () => {
  expect(await readLeadFile(path.join(root, "src"), [root])).toEqual({ ok: false, error: "not_allowed" })
  expect(await readLeadFile("src/a.ts", [root])).toEqual({ ok: false, error: "not_allowed" })
  expect(await readLeadFile(42, [root])).toEqual({ ok: false, error: "not_allowed" })
  await writeFile(path.join(root, "big.txt"), "a".repeat(LEAD_READ_MAX_BYTES + 1))
  expect(await readLeadFile(path.join(root, "big.txt"), [root])).toEqual({ ok: false, error: "too_large" })
  await writeFile(path.join(root, "bin.dat"), Buffer.from([1, 0, 2]))
  expect(await readLeadFile(path.join(root, "bin.dat"), [root])).toEqual({ ok: false, error: "not_allowed" })
})

test("the tool answers only while the lead is on, with plain replies", async () => {
  let active: "ok" | "paused" | "off" = "ok"
  const tool = leadReadFileTool({ roots: () => [root], active: () => active })
  expect(tool.name).toBe("read_file")
  expect(await tool.call({ path: path.join(root, "src", "a.ts") })).toEqual({ text: "hello", isError: false })
  expect(await tool.call({ path: path.join(outside, "b.txt") })).toMatchObject({ isError: true, text: expect.stringMatching(/^Not allowed/) })
  active = "paused"
  expect(await tool.call({ path: path.join(root, "src", "a.ts") })).toMatchObject({ isError: true })
})
