import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { expect, test } from "vitest"
import { directTempCalls } from "./tempCalls.js"

const TESTS = path.resolve(import.meta.dirname, "..")
const ALLOWED = new Set(["tempGuard.ts", "server/tempDir.ts", "server/tempCalls.ts", "server/tempCalls.test.ts"])

test("the check finds mkdtemp, mkdtempSync and tmpdir() calls and nothing else", () => {
  expect(directTempCalls('const a = await mkdtemp(path.join(tmpdir(), "x-"))\nmkdtempSync(p)\nos.tmpdir()')).toEqual([1, 2, 3])
  expect(directTempCalls('const p = "/tmp/x"\n// mkdtemp( in a comment\nconst tmpdirName = 1\ntempDir("got6-")')).toEqual([])
})

test("no test makes a temp folder or reads the temp folder's path directly: they use tempDir", () => {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const rel = path.relative(TESTS, full).split(path.sep).join("/")
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(full)
      } else if (/\.(ts|mts|mjs)$/.test(entry.name) && !ALLOWED.has(rel)) {
        for (const line of directTempCalls(readFileSync(full, "utf8"))) found.push(`tests/${rel}:${line}`)
      }
    }
  }
  walk(TESTS)
  expect(found, "use tempDir from tests/server/tempDir.ts").toEqual([])
})
