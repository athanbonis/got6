import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { isInsideFolders, notesWriteAllowed, type NotesFs } from "../../src/server/permissions/notesAccess.js"

// A fake file system: the listed paths exist (names are case-insensitive); links map a path to its target, "" for a dangling link.
function fake(existing: string[], links: Record<string, string> = {}): NotesFs {
  const known = new Set(existing.map((entry) => entry.toLowerCase()))
  const linked = new Map(Object.entries(links).map(([from, to]) => [from.toLowerCase(), to]))
  return {
    async realpath(file) {
      const target = linked.get(file.toLowerCase())
      if (target === "") throw new Error("ENOENT")
      if (target !== undefined) return target
      if (known.has(file.toLowerCase())) return file
      throw new Error("ENOENT")
    },
    async exists(file) {
      return known.has(file.toLowerCase()) || linked.has(file.toLowerCase())
    },
  }
}

const WIN_ROOT = "C:\\Got6\\spaces\\lead-desk"
const WIN_PATHS = ["C:\\", "C:\\Got6", "C:\\Got6\\spaces", WIN_ROOT, `${WIN_ROOT}\\notes.md`, "C:\\Other"]
const WIN = fake(WIN_PATHS)

test("Windows: a file in the folder, new or old, is inside; the case does not matter", async () => {
  expect(await isInsideFolders(`${WIN_ROOT}\\notes.md`, [WIN_ROOT], "win32", WIN)).toBe(true)
  expect(await isInsideFolders(`${WIN_ROOT}\\new\\today.md`, [WIN_ROOT], "win32", WIN)).toBe(true)
  expect(await isInsideFolders("c:\\GOT6\\Spaces\\LEAD-DESK\\notes.md", [WIN_ROOT], "win32", WIN)).toBe(true)
  expect(await isInsideFolders(`${WIN_ROOT}/notes.md`, [WIN_ROOT], "win32", WIN)).toBe(true)
})

test("Windows: outside, parent hops, the folder itself, relative paths and look-alike names are refused", async () => {
  expect(await isInsideFolders("C:\\Other\\x.md", [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\..\\..\\Other\\x.md`, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(WIN_ROOT, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders("notes.md", [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}-evil\\x.md`, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\x.md`, [], "win32", WIN)).toBe(false)
})

test("Windows: UNC, device paths and alternate data streams are refused", async () => {
  expect(await isInsideFolders("\\\\server\\share\\lead-desk\\x.md", [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders("\\\\?\\C:\\Got6\\spaces\\lead-desk\\x.md", [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders("//server/share/x.md", [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\notes.md:secret`, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\x.md\0.txt`, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await isInsideFolders(42, [WIN_ROOT], "win32", WIN)).toBe(false)
})

test("a link inside the folder that points outside is refused, also a dangling one", async () => {
  const fs = fake(WIN_PATHS, { [`${WIN_ROOT}\\out`]: "C:\\Other", [`${WIN_ROOT}\\gone.md`]: "" })
  expect(await isInsideFolders(`${WIN_ROOT}\\out\\x.md`, [WIN_ROOT], "win32", fs)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\gone.md`, [WIN_ROOT], "win32", fs)).toBe(false)
})

test("POSIX: case matters", async () => {
  const fs = fake(["/", "/data", "/data/Desk"])
  expect(await isInsideFolders("/data/Desk/a.md", ["/data/Desk"], "linux", fs)).toBe(true)
  expect(await isInsideFolders("/data/desk/a.md", ["/data/Desk"], "linux", fs)).toBe(false)
})

test("a call writes only when it names files and all of them are inside", async () => {
  expect(await notesWriteAllowed(undefined, [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await notesWriteAllowed([], [WIN_ROOT], "win32", WIN)).toBe(false)
  expect(await notesWriteAllowed([`${WIN_ROOT}\\a.md`], [WIN_ROOT], "win32", WIN)).toBe(true)
  expect(await notesWriteAllowed([`${WIN_ROOT}\\a.md`, "C:\\Other\\b.md"], [WIN_ROOT], "win32", WIN)).toBe(false)
})

let temp: string
beforeEach(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), "got6-notes-"))
})
afterEach(async () => {
  await rm(temp, { recursive: true, force: true })
})

test("real folders: inside is allowed, a link out is not", async () => {
  const desk = path.join(temp, "desk")
  const outside = path.join(temp, "outside")
  await mkdir(desk)
  await mkdir(outside)
  await writeFile(path.join(desk, "a.md"), "x")
  expect(await isInsideFolders(path.join(desk, "a.md"), [desk])).toBe(true)
  expect(await isInsideFolders(path.join(desk, "sub", "new.md"), [desk])).toBe(true)
  expect(await isInsideFolders(path.join(desk, "..", "outside", "b.md"), [desk])).toBe(false)
  try {
    await symlink(outside, path.join(desk, "link"), "junction")
  } catch {
    return
  }
  expect(await isInsideFolders(path.join(desk, "link", "b.md"), [desk])).toBe(false)
})

test("hidden files and folders still ask: .claude settings, .mcp.json, .git", async () => {
  for (const file of [".claude\\settings.json", ".claude\\settings.local.json", ".mcp.json", ".git\\hooks\\pre-commit", "notes\\.env"]) {
    expect(await isInsideFolders(`${WIN_ROOT}\\${file}`, [WIN_ROOT], "win32", WIN)).toBe(false)
  }
  expect(await isInsideFolders(`${WIN_ROOT}\\notes\\day.md`, [WIN_ROOT], "win32", WIN)).toBe(true)
})

test("agent instruction files and anything in a git checkout still ask", async () => {
  for (const file of ["CLAUDE.md", "notes\\claude.md", "CLAUDE.local.md", "AGENTS.md", "SPACE.md"]) {
    expect(await isInsideFolders(`${WIN_ROOT}\\${file}`, [WIN_ROOT], "win32", WIN)).toBe(false)
  }
  const withRepo = fake([...WIN_PATHS, `${WIN_ROOT}\\repo`, `${WIN_ROOT}\\repo\\.git`])
  expect(await isInsideFolders(`${WIN_ROOT}\\repo\\src\\a.ts`, [WIN_ROOT], "win32", withRepo)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\repo\\a.ts`, [WIN_ROOT], "win32", withRepo)).toBe(false)
  expect(await isInsideFolders(`${WIN_ROOT}\\notes.md`, [WIN_ROOT], "win32", withRepo)).toBe(true)
  const deskIsRepo = fake([...WIN_PATHS, `${WIN_ROOT}\\.git`])
  expect(await isInsideFolders(`${WIN_ROOT}\\notes.md`, [WIN_ROOT], "win32", deskIsRepo)).toBe(false)
})
