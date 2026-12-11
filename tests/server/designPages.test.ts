import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { listDesignPages, MAX_DESIGN_PAGES } from "../../src/server/previews/designPages.js"

let dir: string
let space: string
let design: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-design-pages-"))
  space = path.join(dir, "space")
  design = path.join(space, ".superpowers", "design")
  await mkdir(space, { recursive: true })
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function page(file: string, secondsAgo: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, "<title>x</title>")
  const when = new Date(Date.now() - secondsAgo * 1000)
  await utimes(file, when, when)
}

const names = (list: { name: string }[]) => list.map((entry) => entry.name)

test("no design folder, or an empty one, gives nothing", async () => {
  expect(await listDesignPages([space])).toEqual([])
  await mkdir(design, { recursive: true })
  expect(await listDesignPages([space])).toEqual([])
  expect(await listDesignPages([path.join(dir, "missing")])).toEqual([])
  expect(await listDesignPages([])).toEqual([])
})

test("lists only HTML pages, newest first, with reports/ included", async () => {
  await page(path.join(design, "old.html"), 300)
  await page(path.join(design, "new.htm"), 10)
  await page(path.join(design, "reports", "run.html"), 100)
  await page(path.join(design, "notes.md"), 1)
  await page(path.join(design, "logo.png"), 1)
  await page(path.join(design, "reports", "deeper", "skip.html"), 1)
  const list = await listDesignPages([space])
  expect(names(list)).toEqual(["new.htm", "run.html", "old.html"])
  expect(list[0].path).toBe(path.join(await realOf(space), ".superpowers", "design", "new.htm"))
})

test("equal times go by name", async () => {
  await page(path.join(design, "b.html"), 50)
  await page(path.join(design, "a.html"), 50)
  const when = new Date(Date.now() - 50_000)
  await utimes(path.join(design, "a.html"), when, when)
  await utimes(path.join(design, "b.html"), when, when)
  expect(names(await listDesignPages([space]))).toEqual(["a.html", "b.html"])
})

test("many pages are cut to the newest 20", async () => {
  for (let index = 0; index < 25; index++) await page(path.join(design, `p${String(index).padStart(2, "0")}.html`), index * 10)
  const list = await listDesignPages([space])
  expect(list).toHaveLength(MAX_DESIGN_PAGES)
  expect(list[0].name).toBe("p00.html")
  expect(list.at(-1)?.name).toBe("p19.html")
  expect(await listDesignPages([space], 3)).toHaveLength(3)
})

test("the same page reached from two roots is listed once", async () => {
  await page(path.join(design, "one.html"), 5)
  expect(names(await listDesignPages([space, space]))).toEqual(["one.html"])
})

test("a design folder that links out of the space is not read", async () => {
  const outside = path.join(dir, "outside")
  await page(path.join(outside, "secret.html"), 5)
  await mkdir(path.join(space, ".superpowers"), { recursive: true })
  try {
    await symlink(outside, design, "junction")
  } catch {
    return
  }
  expect(await listDesignPages([space])).toEqual([])
})

test("a page that is a link is not listed", async () => {
  const outside = path.join(dir, "outside.html")
  await writeFile(outside, "x")
  await mkdir(design, { recursive: true })
  try {
    await symlink(outside, path.join(design, "link.html"), "file")
  } catch {
    return
  }
  await page(path.join(design, "real.html"), 5)
  expect(names(await listDesignPages([space]))).toEqual(["real.html"])
})

async function realOf(folder: string): Promise<string> {
  const { realpath } = await import("node:fs/promises")
  return realpath(folder)
}
