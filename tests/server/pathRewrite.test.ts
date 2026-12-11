import { expect, test } from "vitest"
import { isAtOrUnder, movedPath, referencedFolders, rewriteJsonPaths } from "../../src/server/core/pathRewrite.js"

const moves = [{ from: "C:\\Users\\me\\Projects\\acme\\shop", to: "C:\\Users\\me\\Got6\\acme\\shop" }]

test("only the folder itself or what is inside it matches, not a sibling that starts the same", () => {
  expect(isAtOrUnder("C:\\M\\shop", "C:\\M\\shop", true)).toBe(true)
  expect(isAtOrUnder("C:\\M\\shop", "c:/m/shop/src", true)).toBe(true)
  expect(isAtOrUnder("C:\\M\\shop", "C:\\M\\shop-2", true)).toBe(false)
  expect(isAtOrUnder("/m/shop", "/M/shop", false)).toBe(false)
})

test("a moved path keeps its slash style; text that mentions a path stays", () => {
  expect(movedPath("C:\\Users\\me\\Projects\\acme\\shop\\.claude\\worktrees\\a", moves, true)).toBe("C:\\Users\\me\\Got6\\acme\\shop\\.claude\\worktrees\\a")
  expect(movedPath("c:/users/me/projects/acme/shop/src", moves, true)).toBe("C:/Users/me/Got6/acme/shop/src")
  expect(movedPath("see C:\\Users\\me\\Projects\\acme\\shop", moves, true)).toBeNull()
  expect(movedPath("C:\\Users\\me\\Projects\\acme\\shop\nmore", moves, true)).toBeNull()
  expect(movedPath("C:\\Users\\me\\Projects\\acme\\shop-2", moves, true)).toBeNull()
})

test("the longest matching move wins", () => {
  const both = [...moves, { from: "C:\\Users\\me\\Projects\\acme\\shop\\.claude\\worktrees\\a", to: "C:\\Users\\me\\Projects\\acme\\shop\\.claude\\worktrees\\a" }]
  expect(movedPath("C:\\Users\\me\\Projects\\acme\\shop\\.claude\\worktrees\\a\\x", both, true)).toBe("C:\\Users\\me\\Projects\\acme\\shop\\.claude\\worktrees\\a\\x")
})

test("a JSON file keeps its indentation and final newline; nothing to change gives null", () => {
  const text = `${JSON.stringify({ a: { path: "C:\\Users\\me\\Projects\\acme\\shop" }, n: 1 }, null, 2)}\n`
  const changed = rewriteJsonPaths(text, moves, true)
  expect(changed).toEqual({ text: `${JSON.stringify({ a: { path: "C:\\Users\\me\\Got6\\acme\\shop" }, n: 1 }, null, 2)}\n`, count: 1 })
  expect(rewriteJsonPaths(JSON.stringify({ path: "C:\\other" }), moves, true)).toBeNull()
  expect(rewriteJsonPaths("not json", moves, true)).toBeNull()
})

test("referenced folders are the ones two levels below the root", () => {
  const text = JSON.stringify({ a: "/h/Projects/acme/shop/src", b: ["/h/Projects/spaces/notes"], c: "/h/Projects/acme", d: "/elsewhere/x" })
  expect(referencedFolders(text, "/h/Projects", false).map((folder) => folder.replaceAll("\\", "/"))).toEqual(["/h/Projects/acme/shop", "/h/Projects/spaces/notes"])
})
