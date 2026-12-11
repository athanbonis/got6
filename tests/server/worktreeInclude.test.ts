import { expect, test } from "vitest"
import { BLOCK_END, BLOCK_START, readInclude, withExcludeLine, withGot6Block } from "../../src/server/worktrees/worktreeInclude.js"

test("reads Got6's block apart from the owner's lines", () => {
  const text = `node_modules\r\n${BLOCK_START}\n/.env\n/apps/web/.env\n*.bad\n${BLOCK_END}\n.env.*\n`
  expect(readInclude(text)).toEqual({ files: [".env", "apps/web/.env"], otherLines: ["node_modules", ".env.*"] })
  expect(readInclude(null)).toEqual({ files: [], otherLines: [] })
})

test("writes a new file with only Got6's block", () => {
  expect(withGot6Block(null, [".env", "apps/x/.env"])).toBe(`${BLOCK_START}\n/.env\n/apps/x/.env\n${BLOCK_END}\n`)
  expect(withGot6Block(null, [])).toBeNull()
})

test("keeps the owner's lines and replaces only the block", () => {
  const theirs = "# mine\n.env.local\n"
  const once = withGot6Block(theirs, [".env"])
  expect(once).toBe(`# mine\n.env.local\n\n${BLOCK_START}\n/.env\n${BLOCK_END}\n`)
  const twice = withGot6Block(once, [".npmrc"])
  expect(twice).toBe(`# mine\n.env.local\n\n${BLOCK_START}\n/.npmrc\n${BLOCK_END}\n`)
  expect(withGot6Block(twice, [])).toBe("# mine\n.env.local\n")
  expect(withGot6Block(`${BLOCK_START}\n/.env\n${BLOCK_END}\n`, [])).toBeNull()
})

test("adds an exclude line once", () => {
  expect(withExcludeLine(null, "/.worktreeinclude")).toBe("/.worktreeinclude\n")
  expect(withExcludeLine("# git\n*.log", "/.worktreeinclude")).toBe("# git\n*.log\n/.worktreeinclude\n")
  expect(withExcludeLine("/.worktreeinclude\n", "/.worktreeinclude")).toBe("/.worktreeinclude\n")
})
