import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { diskNotebooks, notebookFileName } from "../../src/server/handover/notebooks.js"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-notebooks-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("an agent's notebook is notebooks/<id>.md; none reads as null", async () => {
  const notebooks = diskNotebooks(dir)
  expect(await notebooks.read("pp-abc")).toBeNull()
  await notebooks.write("pp-abc", "## Goal\nShip it.")
  expect(await readFile(path.join(dir, "notebooks", "pp-abc.md"), "utf8")).toBe("## Goal\nShip it.")
  expect(await notebooks.read("pp-abc")).toBe("## Goal\nShip it.")
})

test("an id with path or drive characters stays one file name in the folder", () => {
  for (const id of ["w1:p1", "../up", "a/b", "a\\b", ".."]) {
    const name = notebookFileName(id)
    expect(name).not.toMatch(/[/\\:]/)
    expect(name.startsWith(".")).toBe(false)
  }
})
