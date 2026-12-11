import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { cleanText, createTimedCache, findFiles, firstLine, mergeCommands, parseFrontmatter, readHead } from "../../src/server/engine/agentCommands.js"
import { isAgentCommand } from "../../src/shared/agentCommand.js"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "standup-commands-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("frontmatter reads plain, quoted and folded values and the body after it", () => {
  const text = ["---", "name: tidy", 'description: "Tidy: the imports"', "argument-hint: '[file]'", "notes: >", "  one", "  two", "---", "Body line"].join("\n")
  expect(parseFrontmatter(text)).toEqual({ fields: { name: "tidy", description: "Tidy: the imports", "argument-hint": "[file]", notes: "one two" }, body: "Body line" })
})

test("frontmatter is empty when missing or never closed", () => {
  expect(parseFrontmatter("# Title\ntext").fields).toEqual({})
  expect(parseFrontmatter("---\nname: x\nno end")).toEqual({ fields: {}, body: "" })
})

test("frontmatter accepts CRLF and a byte order mark", () => {
  expect(parseFrontmatter("﻿---\r\ndescription: hi\r\n---\r\nrest").fields).toEqual({ description: "hi" })
})

test("text is flattened to one short line", () => {
  expect(cleanText("a\n\tb\u0007  c")).toBe("a b c")
  expect(cleanText("x".repeat(300))).toHaveLength(200)
  expect(firstLine("\n\n# Do the thing\nmore")).toBe("Do the thing")
})

test("merge keeps the first of each name, ignoring case", () => {
  const a = { name: "clear", description: "built-in", source: "built-in" }
  const b = { name: "Clear", description: "mine", source: "user" }
  const c = { name: "tidy", description: "", source: "user" }
  expect(mergeCommands([[a], [b, c]])).toEqual([a, c])
})

test("the command guard refuses names that could carry other text", () => {
  expect(isAgentCommand({ name: "plug:tidy", description: "", source: "user" })).toBe(true)
  expect(isAgentCommand({ name: "tidy now", description: "", source: "user" })).toBe(false)
  expect(isAgentCommand({ name: "-x", description: "", source: "user" })).toBe(false)
  expect(isAgentCommand({ name: "x", description: "", source: "user", warning: 1 })).toBe(false)
})

test("readHead reads at most the given bytes", async () => {
  const file = path.join(dir, "big.md")
  await writeFile(file, "a".repeat(100))
  expect(await readHead(file, 10)).toBe("a".repeat(10))
  expect(await readHead(path.join(dir, "missing.md"))).toBeNull()
})

test("findFiles walks to the given depth and skips hidden entries and other files", async () => {
  const root = path.join(dir, "root")
  await mkdir(path.join(root, "a", "b", "c"), { recursive: true })
  await mkdir(path.join(root, ".hidden"), { recursive: true })
  await writeFile(path.join(root, "top.md"), "")
  await writeFile(path.join(root, "a", "one.md"), "")
  await writeFile(path.join(root, "a", "b", "c", "deep.md"), "")
  await writeFile(path.join(root, ".hidden", "h.md"), "")
  await writeFile(path.join(root, "skip.txt"), "")
  const found = await findFiles(root, { depth: 1, limit: 10, wanted: (name) => name.endsWith(".md") })
  expect(found.map((file) => path.basename(file)).sort()).toEqual(["one.md", "top.md"])
  expect(await findFiles(root, { depth: 1, limit: 1, wanted: (name) => name.endsWith(".md") })).toHaveLength(1)
  expect(await findFiles(path.join(dir, "none"), { depth: 1, limit: 10, wanted: () => true })).toEqual([])
})

test("findFiles skips a link that leads outside the root", async () => {
  const root = path.join(dir, "root")
  const outside = path.join(dir, "outside")
  await mkdir(path.join(root, "inner"), { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(path.join(root, "inner", "ok.md"), "")
  await writeFile(path.join(outside, "secret.md"), "")
  // A junction needs no admin rights on Windows.
  await symlink(outside, path.join(root, "escape"), "junction")
  await symlink(path.join(root, "inner"), path.join(root, "alias"), "junction")
  const found = await findFiles(root, { depth: 3, limit: 10, wanted: (name) => name.endsWith(".md") })
  expect(found.map((file) => path.basename(file))).toEqual(["ok.md", "ok.md"])
})

test("the cache keeps a result for its time and loads again after", async () => {
  let clock = 0
  let loads = 0
  const cache = createTimedCache<number>(1000, () => clock)
  const load = async () => ++loads
  expect(await cache.get("k", load)).toBe(1)
  clock = 999
  expect(await cache.get("k", load)).toBe(1)
  clock = 1000
  expect(await cache.get("k", load)).toBe(2)
})
