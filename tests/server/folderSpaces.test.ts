import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createSpaceFolder, isSpaceFolderPath, spaceFileText } from "../../src/server/spaces/folderSpaces.js"

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "got6-folder-spaces-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test("createSpaceFolder makes spaces/<slug> with SPACE.md and nothing else", async () => {
  const made = await createSpaceFolder(root, "Shop Front")
  const folder = path.join(root, "spaces", "shop-front")
  expect(made).toEqual({ ok: true, path: folder })
  expect(await readdir(folder)).toEqual(["SPACE.md"])
  expect(await readFile(path.join(folder, "SPACE.md"), "utf8")).toBe(spaceFileText("Shop Front"))
})

test("createSpaceFolder never reuses a folder: a clash gets -2", async () => {
  await mkdir(path.join(root, "spaces", "notes"), { recursive: true })
  await writeFile(path.join(root, "spaces", "notes", "mine.txt"), "keep")
  const made = await createSpaceFolder(root, "Notes")
  expect(made).toEqual({ ok: true, path: path.join(root, "spaces", "notes-2") })
  expect(await readdir(path.join(root, "spaces", "notes"))).toEqual(["mine.txt"])
})

test("createSpaceFolder fails cleanly when the parent cannot be made", async () => {
  const file = path.join(root, "blocked")
  await writeFile(file, "")
  expect(await createSpaceFolder(file, "x")).toEqual({ ok: false })
})

test("spaceFileText names the space and says who edits it", () => {
  const text = spaceFileText("Shop Front")
  expect(text.startsWith("# Shop Front\n")).toBe(true)
  expect(text).toContain("Only the owner edits this file")
})

test("isSpaceFolderPath: only a folder right inside <root>/spaces", () => {
  expect(isSpaceFolderPath(root, path.join(root, "spaces", "notes"))).toBe(true)
  expect(isSpaceFolderPath(root, path.join(root, "spaces", "notes") + path.sep)).toBe(true)
  expect(isSpaceFolderPath(root, path.join(root, "spaces"))).toBe(false)
  expect(isSpaceFolderPath(root, path.join(root, "spaces", "notes", "deeper"))).toBe(false)
  expect(isSpaceFolderPath(root, path.join(root, "projects", "notes"))).toBe(false)
  expect(isSpaceFolderPath(root, path.join(root, "spaces", "..", "acme"))).toBe(false)
})
